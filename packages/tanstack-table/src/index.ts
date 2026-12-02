import {
  CONNECTION_FAILED,
  GridsayError,
  INVALID_ANSWER,
  type PromptData,
  type PromptRequest,
  type RequestOptions,
} from '@gridsay/core';
import { promptOptionsOf, readResponse, requestHeaders } from '@gridsay/core/internal';
import { type ColumnInfo, readColumns, readContext, readFeatures, readSnapshot } from './describe';
import {
  type AssistantFilterValue,
  assistantFilter,
  compileFilter,
  type StoredFilter,
} from './filter';
import { assistantSort } from './sort';
import type { AssistantTable, TableRow, TableSlices } from './types';

export {
  CONNECTION_FAILED,
  GridsayError,
  INVALID_ANSWER,
  NOT_JSON,
  SIGN_IN,
} from '@gridsay/core';
export { type AssistantFilterValue, assistantFilter, type ColumnType } from './filter';
export { assistantGroupedRowModel } from './group';
export { assistantSort } from './sort';
export type { AssistantColumnMeta, AssistantTable } from './types';

export type TableAssistantOptions = RequestOptions & {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
};

export type TableAssistant = {
  /** Answers the question on the table. Rejects with a sentence for the user; the table is then unchanged. */
  ask: (question: string) => Promise<void>;
  /**
   * Puts back what the last answer changed, leaving the rest of the table as it is now.
   * Returns false when there is nothing to undo.
   */
  undo: () => boolean;
  /** True when there is an applied answer to undo. A refusal leaves it unchanged. */
  readonly canUndo: boolean;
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

const fail = (): never => {
  throw new GridsayError(INVALID_ANSWER);
};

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

/** The state the answer sets, or a throw when the table cannot take all of it. */
function plan(table: AssistantTable, data: PromptData): TableSlices {
  if (Object.keys(data.aggregation).length > 0 || 'columns' in data.pivoting || data.chart) fail();
  const on = readFeatures(table);
  const columns = new Map(readColumns(table).map((column) => [column.id, column]));
  const next: TableSlices = {};

  const filters = data.filters.map((filter): StoredFilter => {
    const column = columns.get(filter.column);
    if (!column?.filterable) return fail();
    const stored = { ...filter, value: storedValue(column, filter.value), type: column.type };
    // Throws where the grid could not apply the filter either.
    compileFilter(stored);
    return stored;
  });
  if (on.filtering) {
    next.columnFilters = filterEntries(filters, data.filterOperator === 'or');
    // The answer is the whole filter, as on the grid, where it also clears the quick filter.
    if (table.setGlobalFilter) next.globalFilter = undefined;
  }

  if (data.sorting.some((sort) => !columns.get(sort.column)?.sortable)) fail();
  if (on.sorting) {
    next.sorting = data.sorting.map((sort) => ({
      id: sort.column,
      desc: sort.direction === 'desc',
    }));
  }

  if (data.grouping.some((group) => !columns.get(group.column)?.groupable)) fail();
  if (on.grouping) next.grouping = data.grouping.map((group) => group.column);

  if (data.select > 0 && !on.selection) fail();
  return next;
}

function write(table: AssistantTable, slices: TableSlices) {
  if (slices.columnFilters) table.setColumnFilters?.([...slices.columnFilters]);
  if ('globalFilter' in slices) table.setGlobalFilter?.(slices.globalFilter);
  if (slices.sorting) table.setSorting?.([...slices.sorting]);
  if (slices.grouping) table.setGrouping?.([...slices.grouping]);
  if (slices.rowSelection) table.setRowSelection?.({ ...slices.rowSelection });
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
    return KEYS.every((key) => !(key in target) || same(state[key], target[key]));
  };
  while (!shows()) {
    if (Date.now() > deadline) fail();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Puts `before` back. A change to filters, sorting or grouping sends the table to its first page
 * and folds its rows once its row models recompute, so the page and the expanded rows go back after.
 */
async function restore(table: AssistantTable, before: TableSlices) {
  write(table, before);
  try {
    await settle(table, before);
  } catch {}
  table.getRowModel();
  await tick();
  if (before.pagination) table.setPagination?.({ ...before.pagination });
  const { expanded } = before;
  if (expanded !== undefined) table.setExpanded?.(expanded === true ? true : { ...expanded });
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

/** Applies all of the answer or none of it, and returns the state it replaced. */
async function apply(table: AssistantTable, data: PromptData): Promise<TableSlices> {
  let next: TableSlices;
  try {
    next = plan(table, data);
  } catch {
    return fail();
  }
  const before = pick(table, { ...next, ...(data.select > 0 ? { rowSelection: {} } : {}) });
  try {
    write(table, next);
    await settle(table, next);
    if (data.select > 0) {
      const selected = { rowSelection: firstRows(table, data.select) };
      write(table, selected);
      await settle(table, selected);
    }
  } catch {
    try {
      await restore(table, before);
    } catch {}
    return fail();
  }
  return before;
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

  async function send(query: string) {
    if (!warned && unwired(table)) {
      warned = true;
      console.warn(
        'Gridsay: no column has `filterFn: assistantFilter`, so the assistant cannot filter. ' +
          "Add `defaultColumn: assistantColumn` to the table's options.",
      );
    }
    const columns = readColumns(table);
    const body: PromptRequest = {
      query,
      context: JSON.stringify(readContext(columns)),
      conversationId,
      options: promptOptionsOf(options),
      grid: readSnapshot(table, columns),
    };
    const init = {
      method: 'POST',
      headers: await requestHeaders(options),
      body: JSON.stringify(body),
    };
    let response: Response;
    try {
      response = await fetch(options.url, init);
    } catch (cause) {
      throw new GridsayError(CONNECTION_FAILED, { cause });
    }
    const data = await readResponse(response);
    conversationId = data.conversationId;
    last = await apply(table, data);
  }

  return {
    get canUndo() {
      return last !== undefined;
    },
    // One question at a time, so a follow-up is read from the table after the previous answer is on it.
    ask(question) {
      const result = queue.then(() => send(question));
      queue = result.catch(() => undefined);
      return result;
    },
    undo() {
      if (!last) return false;
      const before = last;
      last = undefined;
      write(table, before);
      // The page and the expanded rows follow; a question asked meanwhile waits for them.
      queue = queue.then(() => restore(table, before)).catch(() => undefined);
      return true;
    },
  };
}
