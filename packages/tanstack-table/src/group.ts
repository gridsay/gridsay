import {
  constructRow,
  type Row,
  type RowData,
  type RowModel,
  type Table,
  type TableFeatures,
  tableMemo,
} from '@tanstack/table-core';

type Group<TRow> = {
  column: string;
  value: unknown;
  /** The data index of the first row, filtered out or not, that falls in the group. */
  first: number;
  members: Member<TRow>[];
  keys: Map<string, Group<TRow>>;
  leaves: TRow[];
};
type Member<TRow> = { row: TRow } | { group: Group<TRow> };

const made = new WeakSet<object>();

/** True when the table forms its groups with `assistantGroupedRowModel`. */
export const groupsLikeTheGrid = (features: object) =>
  'groupedRowModel' in features &&
  typeof features.groupedRowModel === 'function' &&
  made.has(features.groupedRowModel);

/** The grouping atom's value as it is, so that the memo sees when it changes. */
function groupingAtom(atoms: object): unknown {
  if (!('grouping' in atoms)) return undefined;
  const atom = atoms.grouping;
  if (typeof atom !== 'object' || atom === null || !('get' in atom)) return undefined;
  return typeof atom.get === 'function' ? atom.get() : undefined;
}

const columnIds = (grouping: unknown): string[] =>
  Array.isArray(grouping) ? grouping.filter((id) => typeof id === 'string') : [];

function resetRows<TRow extends { id: string; depth: number; parentId?: string; subRows: TRow[] }>(
  rows: readonly TRow[],
  depth: number,
  parentId: string | undefined,
) {
  for (const row of rows) {
    row.depth = depth;
    row.parentId = parentId;
    resetRows(row.subRows, depth + 1, row.id);
  }
}

/**
 * Forms groups as the MUI X Data Grid does: a row with no value for a grouping column skips that
 * level, groups keep the order of the whole data whatever the filter, and at each level the rows
 * come before the groups.
 */
function groupRows<TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
  grouping: readonly string[],
): RowModel<TFeatures, TData> {
  const filtered = table.getPreGroupedRowModel();
  const columns = grouping.filter((id) => table.getColumn(id));
  if (filtered.rows.length === 0 || columns.length === 0) {
    resetRows(filtered.rows, 0, undefined);
    return filtered;
  }
  type TRow = Row<TFeatures, TData>;
  const kept = new Set(filtered.rows);
  const root: Group<TRow> = {
    column: '',
    value: undefined,
    first: 0,
    members: [],
    keys: new Map(),
    leaves: [],
  };
  for (const row of table.getCoreRowModel().rows) {
    const path: Group<TRow>[] = [];
    let parent = root;
    for (const column of columns) {
      const value = row.getValue(column);
      if (value == null) continue;
      const key = `${column}:${String(value)}`;
      let group = parent.keys.get(key);
      if (!group) {
        group = { column, value, first: row.index, members: [], keys: new Map(), leaves: [] };
        parent.keys.set(key, group);
        parent.members.push({ group });
      }
      path.push(group);
      parent = group;
    }
    if (!kept.has(row)) continue;
    parent.members.push({ row });
    for (const group of path) group.leaves.push(row);
  }

  const flatRows: TRow[] = [];
  const rowsById: Record<string, TRow> = {};
  const build = (
    parent: Group<TRow>,
    depth: number,
    parentId: string | undefined,
    values: ReadonlyMap<string, unknown>,
  ): TRow[] => {
    const rows = parent.members.flatMap((member) => ('row' in member ? [member.row] : []));
    const groups = parent.members.flatMap((member) =>
      'group' in member && member.group.leaves.length > 0 ? [member.group] : [],
    );
    const shown: TRow[] = [];
    for (const row of rows) {
      row.depth = depth;
      row.parentId = parentId;
      resetRows(row.subRows, depth + 1, row.id);
      flatRows.push(row);
      rowsById[row.id] = row;
      shown.push(row);
    }
    for (const group of groups) {
      const id = `${parentId === undefined ? '' : `${parentId}>`}${group.column}:${String(group.value)}`;
      const first = group.leaves[0];
      if (!first) continue;
      const row = constructRow(table, id, first.original, group.first, depth, undefined, parentId);
      flatRows.push(row);
      rowsById[id] = row;
      const own = new Map(values).set(group.column, group.value);
      row.subRows = build(group, depth + 1, id, own);
      const aggregates = new Map<string, unknown>();
      Object.assign(row, {
        groupingColumnId: group.column,
        groupingValue: group.value,
        leafRows: group.leaves,
        // A grouping column gives the group's value; any other, the column's aggregate.
        getValue: (columnId: string): unknown => {
          if (own.has(columnId)) return own.get(columnId);
          if (!aggregates.has(columnId)) {
            const column = table.getColumn(columnId);
            const value =
              column && 'getAggregationValue' in column
                ? column.getAggregationValue({ rows: group.leaves })
                : undefined;
            aggregates.set(columnId, value);
          }
          return aggregates.get(columnId);
        },
      });
      shown.push(row);
    }
    return shown;
  };
  return { rows: build(root, 0, undefined, new Map()), flatRows, rowsById };
}

/**
 * Register in place of `createGroupedRowModel()` so that grouped rows match the MUI X Data Grid.
 * The assistant groups only a table that has it.
 */
export function assistantGroupedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = RowData,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  const create = (table: Table<TFeatures, TData>) => {
    let previous: unknown[] | undefined;
    return tableMemo({
      feature: 'columnGroupingFeature',
      table,
      fnName: 'table.getGroupedRowModel',
      memoDeps: () => [
        groupingAtom(table.atoms),
        table.getPreGroupedRowModel(),
        table.getCoreRowModel(),
        table.options.columns,
      ],
      fn: (grouping) => groupRows(table, columnIds(grouping)),
      // As TanStack's own model: a new grouping or a new filter folds the groups and goes to page one.
      onAfterUpdate: () => {
        const inputs = [groupingAtom(table.atoms), table.getPreGroupedRowModel()];
        const changed = previous?.some((input, index) => input !== inputs[index]) ?? false;
        previous = inputs;
        if (!changed) return;
        if ('autoResetExpanded' in table) table.autoResetExpanded();
        if ('autoResetPageIndex' in table) table.autoResetPageIndex();
      },
    });
  };
  made.add(create);
  return create;
}
