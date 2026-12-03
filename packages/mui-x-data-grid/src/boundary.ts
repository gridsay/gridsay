import { isRecord } from '@gridsay/core/internal';
import type { Column, GridApi } from './grid';

/**
 * Every member of the grid the helper touches. Nothing else in the package touches the grid: a
 * test checks the sources, and the generated test fails on a member that is not listed here.
 */
export const MEMBERS = [
  'getAllColumns',
  'privateApi',
  'rootProps.disableColumnFilter',
  'rootProps.disableColumnSorting',
  'rootProps.disableRowGrouping',
  'rootProps.disableAggregation',
  'rootProps.disablePivoting',
  'rootProps.rowSelection',
  'rootProps.rowGroupingColumnMode',
  'rootProps.dataSource',
  'state.filter.filterModel',
  'state.filter.filteredRowsLookup',
  'state.sorting.sortModel',
  'state.rowGrouping.model',
  'state.aggregation.model',
  'state.pivoting.active',
  'state.pivoting.model',
  'state.chartsIntegration.activeChartId',
  'state.rows.loading',
  'getSortedRowIds',
  'getRowNode',
  'getRowNode().type',
  'setRowSelectionModel',
  'setAggregationModel',
  'setPivotActive',
  'subscribeEvent',
  'rootElementRef',
  'unsubscribe',
] as const;
export type Member = (typeof MEMBERS)[number];

/** A call into the grid that threw, or a part of it that is missing or not in the expected shape. */
export type Failure = { member: Member; error: unknown };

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

type RowId = string | number;
type Sort = { field: string; sort: 'asc' | 'desc' | null };
type FilterItem = { field: string; operator: string; value: unknown };
export type PivotModel = {
  columns: { field: string; sort?: 'asc' | 'desc' | undefined; hidden?: boolean | undefined }[];
  rows: { field: string; hidden?: boolean | undefined }[];
  values: { field: string; aggFunc: string; hidden?: boolean | undefined }[];
};

/** `event` fired; `timeout`; `detached`: the grid is no longer mounted; `failed`: a call threw. */
export type WaitResult = 'event' | 'timeout' | 'detached' | 'failed';
/** `subscribed` is known at once: false when the grid would not take the listener. */
export type Wait = Promise<WaitResult> & { cancel: () => void; subscribed: boolean };

/** How often a wait checks that its grid is still mounted. */
const DETACH_CHECK_MS = 50;

const fail = (what: string): never => {
  throw new TypeError(`${what} is missing or not in the shape the tested grid release has`);
};
const isString = (value: unknown): value is string => typeof value === 'string';
const list = (value: unknown, what: string): unknown[] =>
  Array.isArray(value) ? value : fail(what);
const record = (value: unknown, what: string) => (isRecord(value) ? value : fail(what));
const string = (value: unknown, what: string) => (isString(value) ? value : fail(what));
const optional = <T>(value: unknown, check: (v: unknown) => v is T, what: string) =>
  value === undefined || check(value) ? (value as T | undefined) : fail(what);
const isDirection = (value: unknown): value is 'asc' | 'desc' =>
  value === 'asc' || value === 'desc';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

/**
 * The one boundary between the helper and the grid, for one question on one grid. Every call
 * goes through `use`, which never throws: a call that throws, or a part that is missing or in
 * another shape, is handed to `failed` with what was thrown, and gives nothing. Nothing is called
 * once the grid is no longer the one on `apiRef`.
 */
export class Grid {
  /** The grid published `unmount` and no `rootMount` since. */
  private unmounted = false;

  constructor(
    private readonly api: GridApi,
    private readonly failed: (failure: Failure) => void,
  ) {}

  /**
   * Whether the grid is gone, as it says itself: it published `unmount`, no `rootMount` followed,
   * and its root element is no longer in the document. React's strict mode publishes `unmount`
   * on a grid it mounts again: React 19 then attaches the root again (`rootMount`), and React 18
   * never detaches it. A grid whose root cannot be read is taken at its `unmount`.
   */
  gone(): boolean {
    if (!this.unmounted) return false;
    try {
      const ref = record(this.api.rootElementRef, 'rootElementRef');
      if (!('current' in ref)) fail('rootElementRef.current');
      const root = ref.current;
      return !(isRecord(root) && root.isConnected === true);
    } catch (error) {
      this.failed({ member: 'rootElementRef', error });
      return true;
    }
  }

  /** False once the grid is gone: it is then left alone. */
  readonly mounted = (): boolean => !this.gone();

  /**
   * Calls `onGone` once the grid is gone, decided a tick after its `unmount` so a strict-mode
   * remount, which follows at once, is seen first. The returned function stops watching and
   * leaves nothing behind: no listener, no timer.
   */
  watch(onGone: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offs = [
      this.use('subscribeEvent', (api) =>
        api.subscribeEvent('unmount', () => {
          this.unmounted = true;
          clearTimeout(timer);
          timer = setTimeout(() => {
            timer = undefined;
            if (this.gone()) onGone();
          }, 0);
        }),
      ),
      this.use('subscribeEvent', (api) =>
        api.subscribeEvent('rootMount', () => {
          this.unmounted = false;
        }),
      ),
    ];
    return () => {
      clearTimeout(timer);
      timer = undefined;
      for (const off of offs) {
        if (!off) continue;
        try {
          if (typeof off.value !== 'function') fail('the unsubscribe function');
          off.value();
        } catch (error) {
          this.failed({ member: 'unsubscribe', error });
        }
      }
      offs.length = 0;
    };
  }

  private use<T>(member: Member, call: (api: GridApi) => T): { value: T } | undefined {
    if (!this.mounted()) return undefined;
    try {
      return { value: call(this.api) };
    } catch (error) {
      this.failed({ member, error });
      return undefined;
    }
  }

  /** The columns. The one read that may throw: without them there is nothing to describe. */
  columns(): Column[] {
    const columns = this.api.getAllColumns();
    if (!Array.isArray(columns)) fail('getAllColumns()');
    return columns;
  }

  /**
   * Grid-wide props. The public API does not expose them, so they are read from the private API
   * the grid keeps on `apiRef.current`. When any cannot be read, nothing is guessed.
   */
  switches(): Switches | undefined {
    const props = this.use('privateApi', (api) => {
      const symbol = Object.getOwnPropertySymbols(api).find(
        (s) => s.description === 'mui.api_private',
      );
      const privateApi: unknown = symbol ? Reflect.get(api, symbol) : undefined;
      return record(record(privateApi, 'the private API').rootProps, 'the private API');
    })?.value;
    if (!props) return undefined;
    const values: Record<string, unknown> = {};
    let complete = true;
    for (const key of SWITCHES) {
      const read = this.use(`rootProps.${key}`, () => {
        const value = key in props ? props[key] : fail(key);
        // A prop set to `undefined` overrides the grid's default and reads as false, as the grid does.
        const shaped =
          key === 'rowGroupingColumnMode'
            ? value === undefined || value === 'single' || value === 'multiple'
            : value === undefined || isBoolean(value);
        return shaped ? value : fail(key);
      });
      if (read) values[key] = read.value;
      else complete = false;
    }
    // Optional: absent means no data source.
    const dataSource = this.use('rootProps.dataSource', () => props.dataSource != null);
    if (!complete || !dataSource) return undefined;
    return {
      filtering: values.disableColumnFilter !== true,
      sorting: values.disableColumnSorting !== true,
      grouping: values.disableRowGrouping !== true,
      aggregation: values.disableAggregation !== true,
      pivoting: values.disablePivoting !== true,
      selection: values.rowSelection === true,
      multipleGroupingColumns: values.rowGroupingColumnMode === 'multiple',
      dataSource: dataSource.value,
    };
  }

  filterModel(): { items: FilterItem[]; or: boolean } | undefined {
    return this.use('state.filter.filterModel', (api) => {
      const model = record(api.state.filter.filterModel, 'filterModel');
      const items = list(model.items, 'filterModel.items').map((item) => {
        const { field, operator, value } = record(item, 'a filter item');
        return {
          field: string(field, 'a filter item'),
          operator: string(operator, 'a filter item'),
          value,
        };
      });
      return { items, or: model.logicOperator === 'or' };
    })?.value;
  }

  sortModel(): Sort[] | undefined {
    return this.use('state.sorting.sortModel', (api) =>
      list(api.state.sorting.sortModel, 'sortModel').map((item) => {
        const { field, sort } = record(item, 'a sort item');
        return { field: string(field, 'a sort item'), sort: isDirection(sort) ? sort : null };
      }),
    )?.value;
  }

  rowGroupingModel(): string[] | undefined {
    return this.use('state.rowGrouping.model', (api) =>
      list(api.state.rowGrouping.model, 'rowGrouping.model').map((f) => string(f, 'a grouping')),
    )?.value;
  }

  aggregationModel(): Record<string, string> | undefined {
    return this.use('state.aggregation.model', (api) => {
      const model = record(api.state.aggregation.model, 'aggregation.model');
      return Object.fromEntries(
        Object.entries(model).map(([field, fn]) => [field, string(fn, 'an aggregation')]),
      );
    })?.value;
  }

  pivotActive(): boolean | undefined {
    return this.use('state.pivoting.active', (api) => {
      const active: unknown = api.state.pivoting.active;
      return isBoolean(active) ? active : fail('pivoting.active');
    })?.value;
  }

  pivotModel(): PivotModel | undefined {
    return this.use('state.pivoting.model', (api) => {
      const model = record(api.state.pivoting.model, 'pivoting.model');
      const entry = (item: unknown) => {
        const { field, hidden } = record(item, 'a pivot entry');
        return {
          field: string(field, 'a pivot entry'),
          hidden: optional(hidden, isBoolean, 'a pivot entry'),
        };
      };
      return {
        columns: list(model.columns, 'pivoting.model.columns').map((item) => ({
          ...entry(item),
          sort: optional(record(item, 'a pivot column').sort, isDirection, 'a pivot column'),
        })),
        rows: list(model.rows, 'pivoting.model.rows').map(entry),
        values: list(model.values, 'pivoting.model.values').map((item) => ({
          ...entry(item),
          aggFunc: string(record(item, 'a pivot value').aggFunc, 'a pivot value'),
        })),
      };
    })?.value;
  }

  /** The active chart's id, `''` for none. */
  activeChart(): string | undefined {
    return this.use('state.chartsIntegration.activeChartId', (api) =>
      string(api.state.chartsIntegration.activeChartId, 'activeChartId'),
    )?.value;
  }

  rowsLoading(): boolean | undefined {
    return this.use('state.rows.loading', (api) => {
      const rows = record(api.state.rows, 'state.rows');
      // `loading` is the grid's `loading` prop until a data source sets it: undefined is "not loading".
      if (!('loading' in rows)) fail('rows.loading');
      return optional(rows.loading, isBoolean, 'rows.loading') ?? false;
    })?.value;
  }

  /** True once the grid took the call. */
  leavePivot(): boolean {
    return this.use('setPivotActive', (api) => api.setPivotActive(false)) !== undefined;
  }

  setAggregation(model: Record<string, string>): boolean {
    return this.use('setAggregationModel', (api) => api.setAggregationModel(model)) !== undefined;
  }

  /** Selects the first `count` visible leaf rows; true once the grid took the selection. */
  selectTop(count: number): boolean {
    const ids = this.use('getSortedRowIds', (api) =>
      list(api.getSortedRowIds(), 'getSortedRowIds()').map((id) =>
        isString(id) || typeof id === 'number' ? id : fail('a row id'),
      ),
    )?.value;
    const lookup = this.use('state.filter.filteredRowsLookup', (api) => ({
      ...record(api.state.filter.filteredRowsLookup, 'filteredRowsLookup'),
    }))?.value;
    if (!ids || !lookup) return false;
    const picked: RowId[] = [];
    for (const id of ids) {
      if (picked.length >= count) break;
      if (lookup[id] === false) continue;
      const node = this.use('getRowNode', (api) => api.getRowNode(id));
      if (!node) return false;
      const type = this.use('getRowNode().type', () =>
        node.value === null
          ? null
          : string(record(node.value, 'a row node').type, 'a row node type'),
      );
      if (!type) return false;
      if (type.value === 'leaf') picked.push(id);
    }
    const set = this.use('setRowSelectionModel', (api) =>
      api.setRowSelectionModel({ type: 'include', ids: new Set(picked) }),
    );
    return set !== undefined;
  }

  /**
   * Waits for `event`, at most `timeout` ms, and always settles: on the event (when `onEvent`
   * gives true or is left out), at the timeout, at once when the grid is detached, or when a call
   * throws (`onEvent` gives undefined). It settles before cleaning up, so nothing thrown while
   * unsubscribing can hold a question. `cancel` settles it as `failed`.
   */
  wait(
    event: 'rowsSet' | 'aggregationModelChange',
    timeout: number,
    onEvent: () => boolean | undefined = () => true,
  ): Wait {
    let finish: (result: WaitResult) => void = () => {};
    let subscribed = false;
    const settled = new Promise<WaitResult>((resolve) => {
      let done = false;
      let unsubscribe: { value: unknown } | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let watch: ReturnType<typeof setInterval> | undefined;
      finish = (result) => {
        if (done) return;
        done = true;
        resolve(result);
        clearTimeout(timer);
        clearInterval(watch);
        const off: unknown = unsubscribe?.value;
        if (unsubscribe) {
          try {
            if (typeof off !== 'function') return fail('the unsubscribe function');
            off();
          } catch (error) {
            this.failed({ member: 'unsubscribe', error });
          }
        }
      };
      if (!this.mounted()) return finish('detached');
      timer = setTimeout(() => finish('timeout'), timeout);
      watch = setInterval(() => {
        if (!this.mounted()) finish('detached');
      }, DETACH_CHECK_MS);
      unsubscribe = this.use('subscribeEvent', (api) =>
        api.subscribeEvent(event, () => {
          if (done) return;
          if (!this.mounted()) return finish('detached');
          const stop = onEvent();
          if (stop === undefined) finish('failed');
          else if (stop) finish('event');
        }),
      );
      subscribed = unsubscribe !== undefined;
      if (!unsubscribe) finish(this.mounted() ? 'failed' : 'detached');
    });
    return Object.assign(settled, { cancel: () => finish('failed'), subscribed });
  }
}
