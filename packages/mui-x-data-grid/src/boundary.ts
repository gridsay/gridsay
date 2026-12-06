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
  'rootProps.disableColumnSelector',
  'state.filter.filterModel',
  'state.filter.filteredRowsLookup',
  'state.sorting.sortModel',
  'state.rowGrouping.model',
  'state.aggregation.model',
  'state.pivoting.active',
  'state.pivoting.model',
  'state.pivoting.initialColumns',
  'state.chartsIntegration.activeChartId',
  'state.rows.loading',
  'state.columns.columnVisibilityModel',
  'getSortedRowIds',
  'getRowNode',
  'getRowNode().type',
  'setRowSelectionModel',
  'setAggregationModel',
  'setPivotActive',
  'setColumnVisibilityModel',
  'subscribeEvent',
  'rootElementRef',
  'unsubscribe',
] as const;
export type Member = (typeof MEMBERS)[number];

/** A call into the grid that threw, or a part of it that is missing or not in the expected shape. */
/** What failed: a listed member of the grid, or the app's own column functions. */
export type Failure = { member: Member | 'column functions' | 'the description'; error: unknown };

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

/** `event` fired; `timeout`; `detached`: the grid's root left the document; `failed`: a call threw. */
export type WaitResult = 'event' | 'timeout' | 'detached' | 'failed';
/** `subscribed` is known at once: false when the grid would not take the listener. */
export type Wait = Promise<WaitResult> & { cancel: () => void; subscribed: boolean };

/** How often a wait checks that its grid's root is still in the document. */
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
 * An object made as `{}` makes it, in this realm or another: not a Map, a Date, an array or any
 * other class. Every own key is one `Object.entries` gives, so a copy leaves nothing out.
 */
const plain = (value: unknown, what: string) => {
  const object = record(value, what);
  const prototype: unknown = Object.getPrototypeOf(object);
  const made = prototype === null || Object.getPrototypeOf(prototype) === null;
  const whole = Reflect.ownKeys(object).length === Object.keys(object).length;
  return made && whole ? object : fail(what);
};

/**
 * The one boundary between the helper and the grid, for one question on one grid. Every call
 * goes through `use`, which never throws: a call that throws, or a part that is missing or in
 * another shape, is handed to `failed` with what was thrown, and gives nothing. Nothing is called
 * once the grid is no longer the one on `apiRef`.
 */
/**
 * Thrown inside the helper when the grid cannot be described: it was found detached, or the app's
 * column functions threw. The question then goes out without a description, as from MUI's resolver.
 */
export class Undescribed extends Error {}

/** For the generated test: how deep inside the one gate to the grid the helper is now. */
export const gate = { depth: 0 };

export class Grid {
  /** Set once any access found the grid detached: a description read so far is then dropped. */
  detached = false;
  private readonly ref: WeakRef<GridApi>;

  constructor(
    api: GridApi | WeakRef<GridApi>,
    private readonly failed: (failure: Failure) => void,
  ) {
    // Held weakly: a question waiting on its request never keeps an unmounted grid alive.
    this.ref = api instanceof WeakRef ? api : new WeakRef(api);
  }

  /**
   * The grid, when it can take the helper's reads and writes: its root element exists and is in
   * the document. Checked immediately before every access, which all go through `use` and
   * `column`. With React 19.3.1, hiding the grid under `<Activity>` clears its root ref, so a
   * hidden grid counts as not connected and gets the stock handling. The helper never decides
   * that a grid is gone.
   */
  private live(): GridApi | undefined {
    const api = this.ref.deref();
    if (!api) return undefined;
    try {
      const ref = record(api.rootElementRef, 'rootElementRef');
      if (!('current' in ref)) fail('rootElementRef.current');
      const root = ref.current;
      if (isRecord(root) && root.isConnected === true) return api;
    } catch (error) {
      this.failed({ member: 'rootElementRef', error });
    }
    this.detached = true;
    return undefined;
  }

  connected(): boolean {
    return this.live() !== undefined;
  }

  /** The one gate to the grid: checks that it is connected, then calls; never throws. */
  private use<T>(member: Member, call: (api: GridApi) => T): { value: T } | undefined {
    const api = this.live();
    if (!api) return undefined;
    gate.depth += 1;
    try {
      return { value: call(api) };
    } catch (error) {
      this.failed({ member, error });
      return undefined;
    } finally {
      gate.depth -= 1;
    }
  }

  /**
   * Reads from the app's own column definitions and functions (`valueOptions`, `getOptionValue`,
   * `getOptionLabel`), and everything read from what they return, through the same gate. A
   * detached grid, or anything thrown there, makes the grid undescribed: the throw is reported,
   * and the question goes out without a description.
   */
  column<T>(read: () => T): T {
    if (!this.live()) throw new Undescribed();
    gate.depth += 1;
    try {
      return read();
    } catch (error) {
      if (error instanceof Undescribed) throw error;
      if (this.live()) this.failed({ member: 'column functions', error });
      throw new Undescribed();
    } finally {
      gate.depth -= 1;
    }
  }

  /** Inside `column`: before each further call into the app's functions, the grid is still there. */
  still(): void {
    if (!this.live()) throw new Undescribed();
  }

  /** The columns. When they cannot be read, whatever was thrown, the grid is not described. */
  columns(): Column[] {
    const api = this.live();
    if (!api) throw new Undescribed();
    gate.depth += 1;
    try {
      const columns: unknown = api.getAllColumns();
      return Array.isArray(columns) ? columns : fail('getAllColumns()');
    } catch (error) {
      if (this.live()) this.failed({ member: 'getAllColumns', error });
      throw new Undescribed();
    } finally {
      gate.depth -= 1;
    }
  }

  /**
   * Reads from the app's column definitions that only showing and hiding columns needs: what is
   * thrown there is reported, and gives nothing, so the rest of the description stays.
   */
  optional<T>(read: () => T): { value: T } | undefined {
    if (!this.live()) return undefined;
    gate.depth += 1;
    try {
      return { value: read() };
    } catch (error) {
      if (!(error instanceof Undescribed) && this.live()) {
        this.failed({ member: 'column functions', error });
      }
      return undefined;
    } finally {
      gate.depth -= 1;
    }
  }

  /** Anything else thrown while describing the grid: reported, and the grid is not described. */
  undescribed(error: unknown): void {
    if (!(error instanceof Undescribed)) this.failed({ member: 'the description', error });
  }

  /**
   * Grid-wide props. The public API does not expose them, so they are read from the private API
   * the grid keeps on `apiRef.current`. When any cannot be read, nothing is guessed.
   */
  switches(): Switches | undefined {
    const props = this.rootProps();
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

  private rootProps(): Record<string, unknown> | undefined {
    return this.use('privateApi', (api) => {
      const symbol = Object.getOwnPropertySymbols(api).find(
        (s) => s.description === 'mui.api_private',
      );
      const privateApi: unknown = symbol ? Reflect.get(api, symbol) : undefined;
      return record(record(privateApi, 'the private API').rootProps, 'the private API');
    })?.value;
  }

  /** The column panel is on. False also when that cannot be read. */
  columnSelector(): boolean {
    const props = this.rootProps();
    if (!props) return false;
    const on = this.use('rootProps.disableColumnSelector', () => {
      const key = 'disableColumnSelector';
      const value = key in props ? props[key] : fail(key);
      return value === undefined || isBoolean(value) ? value !== true : fail(key);
    });
    return on?.value === true;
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

  /** A copy of the column visibility model: field to boolean, where only `false` hides. */
  visibilityModel(): Record<string, boolean> | undefined {
    return this.use('state.columns.columnVisibilityModel', (api) => {
      const columns = record(api.state.columns, 'state.columns');
      const model = plain(columns.columnVisibilityModel, 'columnVisibilityModel');
      return Object.fromEntries(
        Object.entries(model).map(([field, visible]) => [
          field,
          isBoolean(visible) ? visible : fail('a column visibility'),
        ]),
      );
    })?.value;
  }

  canSetVisibility(): boolean {
    return (
      this.use('setColumnVisibilityModel', (api) =>
        typeof api.setColumnVisibilityModel === 'function'
          ? true
          : fail('setColumnVisibilityModel'),
      ) !== undefined
    );
  }

  /** Replaces the column visibility model; when the grid does not take it, what was thrown. */
  setVisibility(model: Record<string, boolean>): { thrown: unknown } | undefined {
    let thrown: unknown;
    const set = this.use('setColumnVisibilityModel', (api) => {
      try {
        return api.setColumnVisibilityModel
          ? api.setColumnVisibilityModel(model)
          : fail('setColumnVisibilityModel');
      } catch (error) {
        thrown = error;
        throw error;
      }
    });
    return set ? undefined : { thrown };
  }

  /**
   * While pivoting, the app's own `groupable` and `aggregable` by field, from the column
   * definitions the grid keeps aside: the columns it shows then have both set to false.
   */
  pivotSourceLimits(): Map<string, { groupable: unknown; aggregable: unknown }> | undefined {
    return this.use('state.pivoting.initialColumns', (api) => {
      const limits = new Map<string, { groupable: unknown; aggregable: unknown }>();
      // Not in `GridApi`, so that a patch release leaves its type as it was. A Map, from this
      // realm or another: anything else throws here.
      const columns: unknown = Reflect.get(api.state.pivoting, 'initialColumns');
      Reflect.apply(Map.prototype.forEach, columns, [
        (column: unknown, field: unknown) => {
          const { groupable, aggregable } = record(column, 'a pivot source column');
          limits.set(string(field, 'a pivot source column'), { groupable, aggregable });
        },
      ]);
      return limits;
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
      if (!this.connected()) return finish('detached');
      timer = setTimeout(() => finish('timeout'), timeout);
      watch = setInterval(() => {
        if (!this.connected()) finish('detached');
      }, DETACH_CHECK_MS);
      unsubscribe = this.use('subscribeEvent', (api) =>
        api.subscribeEvent(event, () => {
          if (done) return;
          if (!this.connected()) return finish('detached');
          const stop = onEvent();
          if (stop === undefined) finish('failed');
          else if (stop) finish('event');
        }),
      );
      subscribed = unsubscribe !== undefined;
      if (!unsubscribe) finish(this.connected() ? 'failed' : 'detached');
    });
    return Object.assign(settled, { cancel: () => finish('failed'), subscribed });
  }
}
