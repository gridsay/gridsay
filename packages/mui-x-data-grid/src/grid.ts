import {
  CANNOT_APPLY_CODE,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  type PromptData,
} from '@gridsay/core';
import type { Grid } from './boundary';

// Declared here, not taken from the grid's types, so a grid release cannot change this package's API.
// Each mirrors @mui/x-data-grid-premium 9.18.0's own shape where that needs neither its types nor
// `any`; the type test checks MUI's types fit, with `strict` and with `exactOptionalPropertyTypes`.
type RowId = string | number;
// Any object, as MUI's `ValueOptions` accepts (a named interface included).
type ValueOption = string | number | object;
/** MUI's `GridFilterItem['operator']`: its operators, or any other string. */
type FilterOperator =
  | 'contains'
  | 'doesNotContain'
  | 'equals'
  | 'doesNotEqual'
  | 'startsWith'
  | 'endsWith'
  | '='
  | '!='
  | '>'
  | '>='
  | '<'
  | '<='
  | 'is'
  | 'not'
  | 'after'
  | 'onOrAfter'
  | 'before'
  | 'onOrBefore'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isAnyOf'
  | (string & {});

/** The column properties the helper reads. */
export type Column = {
  field: string;
  type?: string;
  filterable?: boolean;
  sortable?: boolean;
  groupable?: boolean;
  pivotable?: boolean;
  aggregable?: boolean;
  hideable?: boolean | undefined;
  availableAggregationFunctions?: string[];
  filterOperators?: readonly { value: string; requiresFilterValue?: boolean }[];
  valueOptions?: ValueOption[] | ((params: { field: string }) => ValueOption[]);
  getOptionValue?: (option: ValueOption) => unknown;
  getOptionLabel?: (option: ValueOption) => string;
};

/** The part of the grid API the helper reads and drives: what `apiRef` must point to. */
export type GridApi = {
  getAllColumns: () => Column[];
  getSortedRowIds: () => RowId[];
  getRowNode: (id: RowId) => { type: string } | null;
  setRowSelectionModel: (
    model: { type: 'include' | 'exclude'; ids: Set<RowId> },
    reason?: 'singleRowSelection' | 'multipleRowsSelection',
  ) => void;
  setAggregationModel: (model: Record<string, string>) => void;
  setPivotActive: (active: boolean | ((prev: boolean) => boolean)) => void;
  // Optional, as are `state.columns` and `Column.hideable`, so a stand-in written for 1.0.0 still
  // fits; without them, no question shows or hides columns.
  setColumnVisibilityModel?: ((model: Record<string, boolean>) => void) | undefined;
  subscribeEvent: (event: 'rowsSet' | 'aggregationModelChange', handler: () => void) => () => void;
  rootElementRef: { readonly current: { readonly isConnected: boolean } | null };
  state: {
    filter: {
      filteredRowsLookup: Record<RowId, false>;
      filterModel: {
        items: { id?: number | string; field: string; operator: FilterOperator; value?: unknown }[];
        logicOperator?: 'and' | 'or';
      };
    };
    sorting: { sortModel: readonly { field: string; sort: 'asc' | 'desc' | null | undefined }[] };
    rowGrouping: { model: string[] };
    aggregation: { model: Record<string, string> };
    pivoting: {
      active: boolean;
      model: {
        columns: { field: string; sort?: 'asc' | 'desc'; hidden?: boolean }[];
        rows: { field: string; hidden?: boolean }[];
        values: { field: string; aggFunc: string; hidden?: boolean }[];
      };
      /** The columns as the app defined them, kept aside while pivoting: any value fits. */
      initialColumns?: unknown;
    };
    chartsIntegration: { activeChartId: string };
    rows: { loading?: boolean };
    /** Read for its `columnVisibilityModel`: any value fits, as any did in 1.0.0. */
    columns?: unknown;
  };
};

/** What a question that let the answer show and hide columns told the server. */
export type Visibility = {
  /** The columns the question let the answer name. */
  described: Set<string>;
  /** Those of them without `hideable: false`. */
  hideable: Set<string>;
  /** Those of them hidden when the question was asked, in column order. */
  hidden: Set<string>;
  /** The columns a question may show or hide now, read again; undefined when they cannot be. */
  changeable: () => Set<string> | undefined;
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
  // A grid whose `onPivotActiveChange` throws may have left pivot mode all the same: then its
  // restore still comes, and the answer must land after it, or the restore erases the answer.
  if (!grid.leavePivot() && grid.pivotActive() !== false) {
    restored.cancel();
    return false;
  }
  const result = await restored;
  if (result === 'failed' || result === 'detached') return false;
  await tick();
  return grid.connected() && grid.pivotActive() === false;
}

/** Selects the top rows once they are this answer's: never rows of a page still loading. */
async function selectWhenLoaded(grid: Grid, top: number, dataSource: boolean) {
  if (dataSource) {
    await tick();
    if (!grid.connected()) return;
    const loading = grid.rowsLoading();
    if (loading === undefined) return;
    if (loading) {
      // Only the grid's own rowsSet says the new rows are there: a timeout selects nothing.
      const result = await grid.wait('rowsSet', 15_000);
      if (result !== 'event') return;
      await tick();
      if (!grid.connected() || grid.rowsLoading() !== false) return;
    }
  }
  if (grid.connected()) grid.selectTop(top);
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
 * Applies what the answer changed against what the question sent, to a copy of the model as it is
 * now, so a column shown or hidden by hand meanwhile stays so. Only columns that could change
 * when the question was asked, and still can, change. One write; when the grid does not take it,
 * one try to put the model back. Gives the error to reject with, if any.
 */
function showAndHide(grid: Grid, sent: Visibility, hidden: Set<string>): GridsayError | undefined {
  const refused = (cause?: unknown) =>
    new GridsayError(INVALID_ANSWER, { code: CANNOT_APPLY_CODE, cause });
  // In pivot mode the grid shows its pivot columns: a change of the model would not be seen.
  if (grid.pivotActive() !== false) return refused();
  const model = grid.visibilityModel();
  if (!model) return refused();
  const next = { ...model };
  const changing: string[] = [];
  for (const field of sent.hideable) {
    const hide = hidden.has(field);
    // Left alone when the answer did not change it, or when it is already as the answer says.
    if (hide === sent.hidden.has(field) || hide === (next[field] === false)) continue;
    if (hide) next[field] = false;
    else delete next[field];
    changing.push(field);
  }
  if (changing.length === 0) return undefined;
  // A column removed or locked while the question was out is not changed, and then nothing is.
  const now = sent.changeable();
  if (!now || changing.some((field) => !now.has(field))) return refused();
  const failed = grid.setVisibility(next);
  if (!failed) return undefined;
  grid.setVisibility(model);
  return refused(failed.thrown);
}

/**
 * Prepares a checked answer for the grid. `response` goes back to the grid, which applies it
 * synchronously; `applied` settles once the helper has finished its own changes after that.
 * Each step runs only on what the steps before it confirmed; the rest is left to the grid.
 * `visibility`: what the question sent, when it let the answer show and hide columns.
 */
export async function adapt(grid: Grid, answer: PromptData, visibility: Visibility | undefined) {
  // The grid, and the conversation it keeps, get the answer without what only the helper applies.
  const { hiddenColumns, ...data } = answer;
  // Dropped when the question did not offer it; checked before any step when it did.
  const sent = hiddenColumns && visibility;
  const hidden = new Set(hiddenColumns);
  if (
    sent &&
    ('columns' in data.pivoting || [...hidden].some((field) => !sent.described.has(field)))
  ) {
    throw new GridsayError(INVALID_ANSWER, { code: INVALID_ANSWER_CODE });
  }
  // A grid whose root is not in the document takes none of the helper's steps: it gets the
  // answer as it is, exactly as from the grid's own resolver.
  const asItIs = { response: data, applied: Promise.resolve() };
  if (!grid.connected()) return asItIs;
  if (sent) {
    // Before the grid applies the rest: a refusal here stops the whole answer.
    const refused = showAndHide(grid, sent, hidden);
    if (!grid.connected()) return asItIs;
    if (refused) throw refused;
  }
  // Read again: the grid may have changed its settings while the question was out.
  const on = grid.switches();
  const pivots = (on ? on.pivoting : true) && 'columns' in data.pivoting;
  // Pivot mode can only be on when pivoting is, so this step needs none of the grid's settings.
  let layoutKnown = true;
  if (!pivots) {
    const active = grid.pivotActive();
    layoutKnown = active === false || (active === true && (await leavePivot(grid)));
    if (!grid.connected()) return asItIs;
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
    if (top > 0 && grid.connected()) await selectWhenLoaded(grid, top, on.dataSource);
    await kept;
  })();
  return { response, applied };
}
