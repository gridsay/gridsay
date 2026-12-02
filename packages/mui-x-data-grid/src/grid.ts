import type { PromptData } from '@gridsay/core';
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

/** The grid release this helper release is tested with. */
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

export type Switches = {
  filtering: boolean;
  sorting: boolean;
  grouping: boolean;
  aggregation: boolean;
  pivoting: boolean;
  selection: boolean;
  multipleGroupingColumns: boolean;
  dataSource: boolean;
};

/**
 * Grid-wide props. The public API does not expose them, so they are read from the private API
 * the grid keeps on `apiRef.current`. When they are not there, `on` is undefined: nothing is guessed.
 */
export function readSwitches(api: object): { on: Switches | undefined; missing: string[] } {
  const symbol = Object.getOwnPropertySymbols(api).find((s) => s.description === 'mui.api_private');
  const privateApi: unknown = symbol && Reflect.get(api, symbol);
  const props = isRecord(privateApi) && isRecord(privateApi.rootProps) ? privateApi.rootProps : {};
  const missing = SWITCHES.filter((key) => !(key in props));
  if (missing.length > 0) return { on: undefined, missing };
  const on = {
    filtering: props.disableColumnFilter !== true,
    sorting: props.disableColumnSorting !== true,
    grouping: props.disableRowGrouping !== true,
    aggregation: props.disableAggregation !== true,
    pivoting: props.disablePivoting !== true,
    selection: props.rowSelection !== false,
    multipleGroupingColumns: props.rowGroupingColumnMode === 'multiple',
    dataSource: props.dataSource != null,
  };
  return { on, missing };
}

/** Called with the name of each part of the grid the helper could not read. */
export type Report = (name: string) => void;

/** Reads one optional part of the grid; when that throws, reports it and gives undefined. */
export function attempt<T>(report: Report, name: string, read: () => T): T | undefined {
  try {
    return read();
  } catch {
    report(name);
    return undefined;
  }
}

/** The active chart's id, `''` for none, or undefined when it cannot be read. */
export const readActiveChart = (api: GridApi, report: Report) =>
  attempt(report, 'state.chartsIntegration', () => {
    const id = api.state.chartsIntegration.activeChartId;
    if (typeof id !== 'string') throw new TypeError('activeChartId');
    return id;
  });

/** Printed once per resolver when part of the grid is not where the tested release keeps it. */
export const untestedGrid = (unread: string[]) =>
  `@gridsay/mui-x-data-grid: this version of MUI X Data Grid Premium has not been tested with this version of the helper, which is tested with ${TESTED_GRID}. ` +
  `It could not read part of the grid (${unread.join(', ')}), so it does not guess it: until a helper release names your grid version as tested, ` +
  `it leaves that part out of what it sends and skips its own steps that depend on it (for the grid's settings: moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation). ` +
  `Questions still go ahead, and the grid applies each answer as it does by default.`;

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

/** How often a wait checks that its grid is still mounted. */
const DETACH_CHECK_MS = 50;

/**
 * Listens to the grid until `timeout`, ending at once when the grid is detached: a detached grid
 * never fires again, and the next question, perhaps on a new grid, must not wait for it.
 */
function listen(
  api: GridApi,
  event: 'rowsSet' | 'aggregationModelChange',
  timeout: number,
  mounted: Mounted,
  report: Report,
  handler: (stop: () => void) => void,
) {
  return new Promise<void>((resolve) => {
    if (!mounted()) return resolve();
    let unsubscribe = () => {};
    const stop = () => {
      clearTimeout(timer);
      clearInterval(watch);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(stop, timeout);
    const watch = setInterval(() => {
      if (!mounted()) stop();
    }, DETACH_CHECK_MS);
    const subscribed = attempt(report, `the ${event} event`, () =>
      api.subscribeEvent(event, () => handler(stop)),
    );
    if (subscribed) unsubscribe = subscribed;
    else stop();
  });
}

const rowsSet = (api: GridApi, timeout: number, mounted: Mounted, report: Report) =>
  listen(api, 'rowsSet', timeout, mounted, report, (stop) => stop());

const sameAggregation = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

/** The charts integration writes back a stale aggregation model a render after a chart update. */
const keepAggregation = (
  api: GridApi,
  aggregation: PromptData['aggregation'],
  mounted: Mounted,
  report: Report,
) =>
  listen(api, 'aggregationModelChange', 500, mounted, report, () => {
    if (mounted() && !sameAggregation(api.state.aggregation.model, aggregation)) {
      api.setAggregationModel(aggregation);
    }
  });

/**
 * Prepares a checked answer for the grid. `response` goes back to the grid, which applies it
 * synchronously; `applied` settles once the helper has finished its own changes after that.
 */
export async function adapt(
  api: GridApi,
  data: PromptData,
  mounted: Mounted,
  on: Switches | undefined,
  report: Report,
) {
  const pivots = (on ? on.pivoting : true) && 'columns' in data.pivoting;
  // Leaving pivot mode restores the pre-pivot state in an effect on the next render, after the
  // grid has applied the answer. Leave first; the effect resets the rows just before restoring.
  // Pivot mode can only be on when pivoting is, so this step needs none of the grid's settings.
  const pivotActive = attempt(report, 'state.pivoting', () => api.state.pivoting.active);
  if (!pivots && pivotActive === true && mounted()) {
    const restored = rowsSet(api, 1_000, mounted, report);
    const left = attempt(report, 'leaving pivot mode', () => {
      api.setPivotActive(false);
      return true;
    });
    // A grid that cannot leave pivot mode here gets the answer as it is; its rows wait ends alone.
    if (left) {
      await restored;
      await tick();
    }
  }
  // Without the grid's settings, the steps that depend on them are skipped, not guessed. The grid
  // is not asked to select either: it would throw for more rows than its filters leave.
  if (!on) return { response: { ...data, select: -1 }, applied: Promise.resolve() };
  const response: PromptData = { ...data, select: -1 };
  if (on.grouping && !pivots && !on.dataSource && data.grouping.length > 0) {
    response.sorting = sortGroups(data, on.multipleGroupingColumns);
  }
  const top = on.selection && data.select > 0 ? data.select : 0;
  const charted = data.chart && !pivots && on.aggregation && readActiveChart(api, report);

  const applied = (async () => {
    const kept = charted ? keepAggregation(api, data.aggregation, mounted, report) : undefined;
    await tick();
    if (top > 0 && mounted()) {
      if (on.dataSource) {
        await tick();
        const loading = attempt(report, 'state.rows', () => api.state.rows.loading);
        // Unknown whether rows are loading: selecting now could pick the old page, so skip it.
        if (loading === undefined) return;
        if (mounted() && loading) {
          await rowsSet(api, 15_000, mounted, report);
          await tick();
        }
      }
      if (mounted()) attempt(report, 'row selection', () => selectTop(api, top));
    }
    await kept;
  })();
  return { response, applied };
}
