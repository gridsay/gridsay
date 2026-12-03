import type {
  AggregationFunction,
  ColumnFilter,
  FilterValue,
  GridColumnLimits,
  GridFeature,
  GridSnapshot,
} from '@gridsay/core';
import { isRecord } from '@gridsay/core/internal';
import type { Grid, PivotModel, Switches } from './boundary';
import { type Column, SINGLE_GROUPING_FIELD } from './grid';

type Option = NonNullable<GridColumnLimits['options']>[number];
type State = NonNullable<GridSnapshot['state']>;

const FUNCTIONS: string[] = ['avg', 'sum', 'min', 'max', 'size'];
const isFunction = (fn: string): fn is AggregationFunction => FUNCTIONS.includes(fn);
const isGenerated = (field: string) => field.startsWith('__') && field.endsWith('__');

/**
 * A singleSelect's options, read as MUI reads them: `valueOptions` called as the column's method
 * with `{ field }`, and the column's own `getOptionValue` and `getOptionLabel` as its methods (the
 * grid gives every singleSelect column its type's defaults, which these fallbacks match).
 */
function readOptions(grid: Grid, column: Column): Option[] {
  let given: unknown;
  try {
    given =
      typeof column.valueOptions === 'function'
        ? column.valueOptions({ field: column.field })
        : column.valueOptions;
  } catch {
    // Options computed from a row (MUI passes one only for a cell) are left out, as documented.
    grid.still();
    return [];
  }
  grid.still();
  if (!Array.isArray(given)) return [];
  const options: Option[] = [];
  for (const option of given) {
    if (options.length >= 500) break;
    grid.still();
    const value: unknown = column.getOptionValue
      ? column.getOptionValue(option)
      : isRecord(option)
        ? option.value
        : option;
    grid.still();
    const label: unknown = column.getOptionLabel
      ? column.getOptionLabel(option)
      : isRecord(option)
        ? option.label
        : option;
    const text = typeof label === 'number' ? String(label) : label;
    if (typeof text !== 'string' || text.length > 255) continue;
    if (typeof value === 'number' || (typeof value === 'string' && value.length <= 255)) {
      options.push({ value, label: text });
    }
  }
  return options;
}

function readLimits(grid: Grid, column: Column): GridColumnLimits {
  const limits: GridColumnLimits = {};
  for (const flag of ['filterable', 'sortable', 'groupable', 'pivotable', 'aggregable'] as const) {
    if (column[flag] === false) limits[flag] = false;
  }
  const functions = column.availableAggregationFunctions?.filter((fn) => fn.length <= 64);
  if (functions) limits.aggregationFunctions = functions.slice(0, 32);
  const options = readOptions(grid, column);
  if (options.length > 0) limits.options = options;
  return limits;
}

function toFilterValue(value: unknown): FilterValue | undefined {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (!Array.isArray(value)) return undefined;
  if (value.every((item) => typeof item === 'number')) return value;
  const texts = value.map(toText);
  // A value the helper cannot put into words is left out rather than guessed.
  return texts.every((text) => text !== undefined) ? (texts as string[]) : undefined;
}

/** A filter value as text, or undefined when it has none (`String` throws on some objects). */
function toText(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  try {
    return String(value);
  } catch {
    return undefined;
  }
}

function readFilters(
  items: NonNullable<ReturnType<Grid['filterModel']>>['items'],
  columns: Map<string, Column>,
): ColumnFilter[] {
  return items.flatMap((item) => {
    const valueless =
      columns.get(item.field)?.filterOperators?.find((o) => o.value === item.operator)
        ?.requiresFilterValue === false;
    const value = valueless ? '' : toFilterValue(item.value);
    // The grid ignores an item that still lacks its value.
    if (
      value === undefined ||
      (!valueless && (value === '' || (Array.isArray(value) && !value.length)))
    ) {
      return [];
    }
    return [{ column: item.field, operator: item.operator, value }];
  });
}

/**
 * The grid's current view, or undefined when part of it cannot be read: a partial state would
 * tell the server the missing part is empty, so it is left out whole.
 */
function readState(grid: Grid, columns: Map<string, Column>): State | undefined {
  const filter = grid.filterModel();
  const sortModel = grid.sortModel();
  const rowGrouping = grid.rowGroupingModel();
  const aggregation = grid.aggregationModel();
  const active = grid.pivotActive();
  const model = active ? grid.pivotModel() : undefined;
  if (!filter || !sortModel || !rowGrouping || !aggregation || active === undefined)
    return undefined;
  if (active && !model) return undefined;

  const state: State = {};
  const filters = grid.column(() => readFilters(filter.items, columns));
  if (filters.length > 0) state.filters = filters;
  if (filters.length > 1 && filter.or) state.filterOperator = 'or';

  const grouping = active ? [] : rowGrouping;
  const sorts = sortModel.flatMap((item) => {
    const column =
      item.field === SINGLE_GROUPING_FIELD
        ? grouping[0]
        : item.field.replace(/^__row_group_by_columns_group_(.+)__$/, '$1');
    return item.sort && column && !isGenerated(column) ? [{ column, direction: item.sort }] : [];
  });
  if (sorts.length > 0) state.sorting = sorts;

  if (model) {
    state.pivoting = readPivot(model);
    return state;
  }
  if (grouping.length > 0) state.grouping = grouping.map((column) => ({ column }));
  const functions = Object.entries(aggregation).flatMap(([field, fn]) =>
    isFunction(fn) ? [[field, fn] as const] : [],
  );
  if (functions.length > 0) state.aggregation = Object.fromEntries(functions);
  return state;
}

function readPivot(model: PivotModel) {
  return {
    columns: model.columns
      .filter((c) => !c.hidden)
      .map((c) => ({ column: c.field, direction: c.sort ?? ('asc' as const) })),
    rows: model.rows.filter((r) => !r.hidden).map((r) => r.field),
    values: model.values.flatMap((v) =>
      !v.hidden && isFunction(v.aggFunc) ? [{ [v.field]: v.aggFunc }] : [],
    ),
  };
}

function switchedOff(on: Switches): GridFeature[] {
  const off: GridFeature[] = [];
  if (!on.filtering) off.push('filtering');
  if (!on.sorting) off.push('sorting');
  if (!on.grouping) off.push('grouping');
  if (!on.aggregation) off.push('aggregation');
  if (!on.pivoting) off.push('pivoting');
  if (!on.selection) off.push('selection');
  return off;
}

/**
 * What the grid allows and shows, from its columns (read first, by the caller: the one read that
 * may refuse a question), leaving out everything at its default and whatever cannot be read.
 */
export function readSnapshot(
  grid: Grid,
  allColumns: Column[],
  on: Switches | undefined,
): GridSnapshot {
  const disabled: GridFeature[] = [];
  // Settings the helper could not read are left out rather than guessed; the grid itself still
  // ignores the parts of an answer for features it has switched off, and a chart without one.
  if (on) disabled.push(...switchedOff(on));
  if (grid.activeChart() === '') disabled.push('charts');

  // The columns are the app's own definitions: everything read from them goes through the gate.
  const { columns, byField } = grid.column(() => {
    const columns: NonNullable<GridSnapshot['columns']> = {};
    const byField = new Map<string, Column>();
    for (const column of allColumns) {
      const field: unknown = column.field;
      if (typeof field !== 'string' || isGenerated(field) || field.length > 255) continue;
      byField.set(field, column);
      const limits = readLimits(grid, column);
      if (Object.keys(limits).length > 0) columns[field] = limits;
      grid.still();
    }
    return { columns, byField };
  });
  const state = readState(grid, byField);

  const snapshot: GridSnapshot = {};
  if (disabled.length > 0) snapshot.disabled = disabled;
  if (Object.keys(columns).length > 0) snapshot.columns = columns;
  // Sent even when empty: the server takes it over the conversation's last answer. Left out only
  // when it cannot be read, so the server keeps the conversation's last answer instead.
  if (state) snapshot.state = state;
  return snapshot;
}
