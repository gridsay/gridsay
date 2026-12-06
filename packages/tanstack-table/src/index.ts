import {
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  type Features,
  type GridSnapshot,
  GridsayError,
  INVALID_ANSWER,
  type PromptData,
  type PromptRequest,
  type RequestOptions,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
import { featuresOf, promptOptionsOf, readResponse, requestHeaders } from '@gridsay/core/internal';
import { type ColumnInfo, readColumns, readContext, readFeatures, readSnapshot } from './describe';
import {
  type AssistantFilterValue,
  assistantFilter,
  compileFilter,
  OPERATORS,
  type StoredFilter,
} from './filter';
import { assistantSort } from './sort';
import type { AssistantTable, TableRow, TableSlices } from './types';

export {
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  NOT_JSON,
  NOT_JSON_CODE,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
export { assistantFilter, type ColumnType } from './filter';
export { assistantGroupedRowModel } from './group';
export { assistantSort } from './sort';
export type { AssistantColumnMeta, AssistantTable } from './types';

/** `ask` rejects with this, code `RESET_CODE`, when `reset()` was called before its answer arrived. */
export const RESET = 'The conversation was reset before this answer arrived.';
export const RESET_CODE = 'reset';
/** `ask` rejects with this, code `CANNOT_APPLY_CODE`, when the table cannot take the answer. */
export const CANNOT_APPLY = 'This answer could not be applied to the table.';

export type TableAssistantOptions = RequestOptions & {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
  /**
   * What questions may change, sent with each one: `false` switches an ability off, `true` asks for
   * one your key allows only when asked. `columnVisibility: true` also lets questions hide and show
   * columns, on a table with `columnVisibilityFeature`.
   */
  features?: Features;
};

export type TableAssistant = {
  /**
   * Answers the question on the table, with `features` over the page's for this question only.
   * Rejects with a `GridsayError`; an answer the table cannot take is not applied, or is taken
   * back. After `reset()`, a part already applied stays, and so does a part whose setter throws
   * while it is taken back.
   */
  ask: {
    (question: string): Promise<void>;
    (question: string, options: { features?: Features } | undefined): Promise<void>;
  };
  /**
   * Puts back what the last answer changed, leaving the rest of the table as it is now.
   * Returns false, doing nothing, when there is nothing to undo or a question is pending. Throws
   * the first error a setter threw, after the others ran; the undo can then be tried again.
   */
  undo: () => boolean;
  /**
   * True when there is an applied answer to undo and no question is pending. A refusal leaves the
   * answer to undo as it was.
   */
  readonly canUndo: boolean;
  /**
   * Starts a new conversation and forgets what `undo` would put back; the table stays as it is.
   * A question still waiting for its answer rejects with `RESET` and changes the table no further.
   * A request already sent is not cancelled: the server may still answer it, and charge for it.
   */
  reset: () => void;
};

/**
 * The one line a table needs: `defaultColumn: assistantColumn`, or spread it into the columns the
 * assistant may filter and sort. Filters and sorts as the MUI X Data Grid does.
 */
export const assistantColumn = {
  filterFn: assistantFilter,
  sortFn: assistantSort,
  // Empty cells reach `assistantSort`, which puts them first, rather than TanStack's own rule.
  sortUndefined: false,
} as const;

/** How long a table that owns its state outside TanStack (React state, say) has to take an answer. */
const SETTLE_TIMEOUT = 1_000;
const KEYS = ['columnFilters', 'globalFilter', 'sorting', 'grouping', 'rowSelection'] as const;

function cannotApply(detail: string): never {
  throw new GridsayError(CANNOT_APPLY, { code: CANNOT_APPLY_CODE, detail });
}

const VERBS = { filterable: 'filtered', sortable: 'sorted', groupable: 'grouped' } as const;

/** The column `id` names, or a throw naming the part of the answer when it cannot be used for it. */
function usable(
  part: string,
  id: string,
  column: ColumnInfo | undefined,
  can: keyof typeof VERBS,
): ColumnInfo {
  const name = JSON.stringify(id);
  if (!column) return cannotApply(`${part}: no column ${name}`);
  if (!column[can]) return cannotApply(`${part}: column ${name} cannot be ${VERBS[can]}`);
  return column;
}

/** A singleSelect filter names an option by its label; the table holds its value. */
function storedValue(column: ColumnInfo, value: StoredFilter['value']): StoredFilter['value'] {
  if (column.type !== 'singleSelect' || Array.isArray(value)) return value;
  return column.options.find((option) => option.label === value)?.value ?? value;
}

/** One entry per column for AND; one entry holding every filter for OR. */
function filterEntries(filters: StoredFilter[], or: boolean) {
  if (or && filters.length > 1) {
    const value: AssistantFilterValue = { logic: 'or', filters };
    return [{ id: filters[0]?.column ?? '', value }];
  }
  const byColumn = new Map<string, StoredFilter[]>();
  for (const filter of filters) {
    const list = byColumn.get(filter.column);
    if (list) list.push(filter);
    else byColumn.set(filter.column, [filter]);
  }
  return [...byColumn].map(([id, list]) => {
    const value: AssistantFilterValue = { logic: 'and', filters: list };
    return { id, value };
  });
}

/** What the question sent: the columns it described and the table's snapshot. */
type Sent = { columns: readonly ColumnInfo[]; grid: GridSnapshot };

type Visibility = Readonly<Record<string, boolean>>;
type VisibilityChange = NonNullable<TableSlices['visibilityChange']>;

/**
 * The columns the answer hid or showed, against the hidden ones the question sent; undefined when
 * there are none. Each must still be a column that can hide now, or nothing is written.
 */
function visibility(
  hidden: readonly string[],
  { columns, grid }: Sent,
  live: ReadonlyMap<string, ColumnInfo>,
): VisibilityChange | undefined {
  if (!grid.accepts?.includes('hiddenColumns')) {
    cannotApply('hiddenColumns: column visibility is off');
  }
  const described = new Set(columns.map((column) => column.id));
  for (const id of hidden) {
    if (!described.has(id)) cannotApply(`hiddenColumns: no column ${JSON.stringify(id)}`);
  }
  const was = new Set(grid.state?.hiddenColumns);
  const now = new Set(hidden);
  const changed = columns.filter((column) => was.has(column.id) !== now.has(column.id));
  for (const { id, hideable } of changed) {
    const name = JSON.stringify(id);
    const column = live.get(id);
    if (!column) cannotApply(`hiddenColumns: no column ${name}`);
    const verb = now.has(id) ? 'hidden' : 'shown';
    if (!hideable || !column.hideable)
      cannotApply(`hiddenColumns: column ${name} cannot be ${verb}`);
  }
  if (changed.length === 0) return undefined;
  return {
    hide: changed.filter(({ id }) => now.has(id)).map(({ id }) => id),
    show: changed.filter(({ id }) => was.has(id)).map(({ id }) => id),
  };
}

/**
 * `previous`, the map the owner holds when it runs the update, with the change made: hidden is
 * `false`, shown is no entry, any id an own key. A column that can no longer hide stays as it is,
 * so the answer does not settle and is refused. When the hidden columns change, `previous` is what
 * a rollback and undo put back; a replayed update records it again.
 */
function changeOn(
  table: AssistantTable,
  previous: Record<string, boolean>,
  { hide, show }: VisibilityChange,
  before?: TableSlices,
): Record<string, boolean> {
  const can = new Set(
    table
      .getAllLeafColumns()
      .filter((column) => column.getCanHide?.())
      .map((column) => column.id),
  );
  const shown = new Set(show.filter((id) => can.has(id)));
  const entries = Object.entries(previous).filter(([id]) => !shown.has(id));
  for (const id of hide) if (can.has(id)) entries.push([id, false]);
  const next = Object.fromEntries(entries);
  const changes = !sameHidden(next, previous);
  if (before) before.columnVisibility = changes ? previous : undefined;
  return changes ? next : previous;
}

const hiddenIn = (map: Visibility) => Object.keys(map).filter((id) => map[id] === false);

/** By which columns are hidden: an owner may order the map, or store `true`, as it likes. */
function sameHidden(map: Visibility, target: Visibility) {
  const hidden = new Set(hiddenIn(map));
  const wanted = hiddenIn(target);
  return hidden.size === wanted.length && wanted.every((id) => hidden.has(id));
}

const takes = (map: Visibility, { hide, show }: VisibilityChange) =>
  hide.every((id) => map[id] === false) && show.every((id) => map[id] !== false);

/** The state the answer sets, or a `CANNOT_APPLY` naming what the table cannot take. */
function plan(table: AssistantTable, data: PromptData, sent: Sent): TableSlices {
  if (Object.keys(data.aggregation).length > 0) cannotApply('aggregation: not supported');
  if ('columns' in data.pivoting) cannotApply('pivoting: not supported');
  if (data.chart) cannotApply('chart: not supported');
  const on = readFeatures(table);
  const columns = new Map(readColumns(table).map((column) => [column.id, column]));
  const next: TableSlices = {};

  const filters = data.filters.map((filter): StoredFilter => {
    const column = usable('filters', filter.column, columns.get(filter.column), 'filterable');
    const stored = { ...filter, value: storedValue(column, filter.value), type: column.type };
    try {
      // Throws where the grid could not apply the filter either.
      compileFilter(stored);
    } catch {
      // Never the value: it comes from the user's question and would reach error trackers.
      const name = `column ${JSON.stringify(column.id)} (${column.type})`;
      const operator = JSON.stringify(filter.operator);
      cannotApply(
        OPERATORS[column.type].includes(filter.operator)
          ? `filters: ${name} cannot take that value for ${operator}`
          : `filters: ${name} has no operator ${operator}`,
      );
    }
    return stored;
  });
  if (on.filtering) {
    next.columnFilters = filterEntries(filters, data.filterOperator === 'or');
    // The answer is the whole filter, as on the grid, where it also clears the quick filter.
    if (table.setGlobalFilter) next.globalFilter = undefined;
  }

  for (const sort of data.sorting) {
    usable('sorting', sort.column, columns.get(sort.column), 'sortable');
  }
  if (on.sorting) {
    next.sorting = data.sorting.map((sort) => ({
      id: sort.column,
      desc: sort.direction === 'desc',
    }));
  }

  for (const group of data.grouping) {
    usable('grouping', group.column, columns.get(group.column), 'groupable');
  }
  if (on.grouping) next.grouping = data.grouping.map((group) => group.column);

  if (data.hiddenColumns !== undefined) {
    const change = visibility(data.hiddenColumns, sent, columns);
    if (change) next.visibilityChange = change;
  }

  if (data.select > 0 && !on.selection) cannotApply('select: row selection is off');
  return next;
}

/** Runs one setter: at once, or only while no reset has come, or ignoring a throw. */
type Run = (set: () => void) => void;
const call: Run = (set) => set();

/** Runs each setter on its own and none after a reset; `failures` keeps what they threw, in order. */
function guarded(live: () => boolean) {
  const failures: unknown[] = [];
  const run: Run = (set) => {
    if (!live()) return;
    try {
      set();
    } catch (error) {
      failures.push(error);
    }
  };
  return { run, failures };
}

/** Writes `slices`; the visibility change records in `before` what it replaced. */
function write(table: AssistantTable, slices: TableSlices, run: Run = call, before?: TableSlices) {
  const { columnFilters, sorting, grouping, rowSelection, columnVisibility, visibilityChange } =
    slices;
  if (columnFilters) run(() => table.setColumnFilters?.([...columnFilters]));
  if ('globalFilter' in slices) run(() => table.setGlobalFilter?.(slices.globalFilter));
  if (sorting) run(() => table.setSorting?.([...sorting]));
  if (grouping) run(() => table.setGrouping?.([...grouping]));
  if (rowSelection) run(() => table.setRowSelection?.({ ...rowSelection }));
  if (columnVisibility) run(() => table.setColumnVisibility?.(() => ({ ...columnVisibility })));
  // Made on the map the owner holds when it applies it, so a change queued before it stays.
  if (visibilityChange) {
    run(() =>
      table.setColumnVisibility?.((previous) =>
        changeOn(table, previous, visibilityChange, before),
      ),
    );
  }
}

/** The current value of each slice `keys` names, with the page and the expanded rows. */
function pick(table: AssistantTable, keys: TableSlices): TableSlices {
  const state = table.store.get();
  const before: TableSlices = {};
  if (keys.columnFilters) before.columnFilters = state.columnFilters ?? [];
  if ('globalFilter' in keys) before.globalFilter = state.globalFilter;
  if (keys.sorting) before.sorting = state.sorting ?? [];
  if (keys.grouping) before.grouping = state.grouping ?? [];
  if (keys.rowSelection) before.rowSelection = state.rowSelection ?? {};
  if (state.pagination) before.pagination = state.pagination;
  if (state.expanded !== undefined) before.expanded = state.expanded;
  return before;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Resolves once the table shows `target`, which a state owner outside TanStack does on its next render. */
async function settle(table: AssistantTable, target: TableSlices) {
  const deadline = Date.now() + SETTLE_TIMEOUT;
  const shows = () => {
    const state = table.store.get();
    const map = state.columnVisibility ?? {};
    return (
      KEYS.every((key) => !(key in target) || same(state[key], target[key])) &&
      (!target.columnVisibility || sameHidden(map, target.columnVisibility)) &&
      (!target.visibilityChange || takes(map, target.visibilityChange))
    );
  };
  while (!shows()) {
    if (Date.now() > deadline)
      cannotApply('state: the table did not show the answer within 1 second');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Puts `before` back. A change to filters, sorting or grouping sends the table to its first page
 * and folds its rows once its row models recompute, so the page and the expanded rows go back after.
 * Each setter runs on its own, so one that throws does not keep the others from putting their part
 * back; none runs once `live` is false (a reset).
 */
async function restore(table: AssistantTable, before: TableSlices, live: () => boolean) {
  if (!live()) return;
  const { run } = guarded(live);
  write(table, before, run);
  try {
    await settle(table, before);
  } catch {}
  if (!live()) return;
  table.getRowModel();
  await tick();
  const { pagination, expanded } = before;
  if (pagination) run(() => table.setPagination?.({ ...pagination }));
  if (expanded !== undefined) {
    run(() => table.setExpanded?.(expanded === true ? true : { ...expanded }));
  }
}

/** The first `count` data rows in the order shown, inside groups too, as the grid selects them. */
function firstRows(table: AssistantTable, count: number) {
  const selection: Record<string, true> = {};
  let left = count;
  const visit = (rows: readonly TableRow[]) => {
    for (const row of rows) {
      if (left === 0) return;
      if (row.subRows.length > 0) {
        visit(row.subRows);
      } else {
        selection[row.id] = true;
        left -= 1;
      }
    }
  };
  visit(table.getSortedRowModel().rows);
  return selection;
}

/**
 * Applies all of the answer or none of it, and returns the state it replaced. Once `live` is false
 * (a reset), it writes nothing more, not even to put the view back.
 */
async function apply(
  table: AssistantTable,
  data: PromptData,
  sent: Sent,
  live: () => boolean,
): Promise<TableSlices> {
  const next = plan(table, data, sent);
  const before = pick(table, { ...next, ...(data.select > 0 ? { rowSelection: {} } : {}) });
  // A setter may call `reset()`; the setters after it then write nothing.
  const unlessReset: Run = (set) => {
    if (live()) set();
  };
  try {
    write(table, next, unlessReset, before);
    await settle(table, next);
    if (data.select > 0 && live()) {
      const selected = { rowSelection: firstRows(table, data.select) };
      write(table, selected, unlessReset);
      await settle(table, selected);
    }
  } catch (cause) {
    try {
      await restore(table, before, live);
    } catch {}
    if (cause instanceof GridsayError) throw cause;
    throw new GridsayError(CANNOT_APPLY, {
      code: CANNOT_APPLY_CODE,
      detail: 'state: the table threw on the answer',
      cause,
    });
  }
  return before;
}

/** A promise that rejects with `RESET` when tripped, for every question asked before it was. */
function tripwire() {
  let trip = () => {};
  const tripped = new Promise<never>((_, reject) => {
    trip = () => reject(new GridsayError(RESET, { code: RESET_CODE }));
  });
  tripped.catch(() => undefined);
  return { trip, tripped };
}

/** True when the table could filter but no column has the plugin's filter function. */
function unwired(table: AssistantTable) {
  const columns = table.getAllLeafColumns().filter((column) => column.getCanFilter?.());
  return (
    readFeatures(table).filtering &&
    columns.length > 0 &&
    columns.every((column) => column.getFilterFn?.() !== assistantFilter)
  );
}

/**
 * The TanStack Table counterpart of `createPromptResolver`: give it the table, ask in words.
 * Columns the assistant may filter and sort need `assistantColumn`.
 */
export function createTableAssistant(
  table: AssistantTable,
  options: TableAssistantOptions,
): TableAssistant {
  let conversationId: string | undefined;
  let last: TableSlices | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let warned = false;
  // `reset()` starts a new generation; a question from an older one must not touch anything.
  let generation = 0;
  let wire = tripwire();
  // Questions of this generation not yet settled; undo waits until there are none.
  let pending = 0;

  async function send(query: string, asked: Features | undefined, live: () => boolean) {
    const stale = () => {
      if (!live()) throw new GridsayError(RESET, { code: RESET_CODE });
    };
    stale();
    const features = featuresOf(options.features, asked);
    if (!warned && unwired(table)) {
      warned = true;
      console.warn(
        'Gridsay: no column has `filterFn: assistantFilter`, so the assistant cannot filter. ' +
          "Add `defaultColumn: assistantColumn` to the table's options.",
      );
    }
    const columns = readColumns(table);
    const grid = readSnapshot(table, columns, features?.columnVisibility === true);
    const body: PromptRequest = {
      query,
      context: JSON.stringify(readContext(columns)),
      conversationId,
      options: promptOptionsOf(options, features),
      grid,
    };
    const init = {
      method: 'POST',
      headers: await requestHeaders(options),
      body: JSON.stringify(body),
    };
    stale();
    let response: Response;
    try {
      response = await fetch(options.url, init);
    } catch (cause) {
      throw new GridsayError(CONNECTION_FAILED, { code: CONNECTION_FAILED_CODE, cause });
    }
    const data = await readResponse(response);
    stale();
    conversationId = data.conversationId;
    const before = await apply(table, data, { columns, grid }, live);
    stale();
    last = before;
  }

  return {
    get canUndo() {
      return last !== undefined && pending === 0;
    },
    // One question at a time, so a follow-up is read from the table after the previous answer is on it.
    ask(question, asked?: { features?: Features }) {
      const own = generation;
      const live = () => own === generation;
      let dispatch: () => Promise<void>;
      try {
        const features = typeof asked === 'object' ? featuresOf(asked?.features) : undefined;
        dispatch = () => send(question, features, live);
      } catch (cause) {
        dispatch = () => Promise.reject(cause);
      }
      const result = queue.then(dispatch).catch((cause: unknown) => {
        if (cause instanceof GridsayError) throw cause;
        throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause });
      });
      queue = result.catch(() => undefined);
      pending += 1;
      return Promise.race([result, wire.tripped]).finally(() => {
        if (live()) pending -= 1;
      });
    },
    undo() {
      // While a question is pending, its answer would land on top of what undo puts back.
      if (!last || pending > 0) return false;
      const before = last;
      const own = generation;
      const live = () => own === generation;
      const { run, failures } = guarded(live);
      write(table, before, run);
      // The other setters have run; this undo stays to be tried again.
      if (failures.length > 0) throw failures[0];
      last = undefined;
      // The page and the expanded rows follow; a question asked meanwhile waits for them.
      queue = queue.then(() => restore(table, before, live)).catch(() => undefined);
      return true;
    },
    reset() {
      generation += 1;
      conversationId = undefined;
      last = undefined;
      pending = 0;
      // A new question does not wait for an answer nobody will use.
      queue = Promise.resolve();
      wire.trip();
      wire = tripwire();
    },
  };
}
