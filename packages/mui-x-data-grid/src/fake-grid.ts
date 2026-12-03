import type { GridRowId } from '@mui/x-data-grid-premium';
import type { Column, GridApi } from './grid';

/** A test double of the grid: plain state, plus a record of what the helper changed. */
export function fakeGrid(rootProps: Record<string, unknown> = {}) {
  const listeners = {
    rowsSet: new Set<() => void>(),
    aggregationModelChange: new Set<() => void>(),
    unmount: new Set<() => void>(),
    rootMount: new Set<() => void>(),
  };
  const emit = (event: keyof typeof listeners) => {
    for (const listener of [...listeners[event]]) listener();
  };
  const root = { isConnected: true };
  const grid: {
    columns: Column[];
    ids: GridRowId[];
    groups: Set<GridRowId>;
    selected?: GridRowId[];
    pivotChanges: boolean[];
    emitRowsSet: () => void;
    /** As the grid does when React unmounts it: detaches its root, then publishes `unmount`. */
    unmount: () => void;
    /** React 19's strict mode: `unmount`, then the root attached again and `rootMount`. */
    strictRemount: () => void;
    /** Listeners the grid holds, for checking that nothing is left behind. */
    listenerCount: () => number;
  } = {
    columns: [],
    ids: [],
    groups: new Set(),
    pivotChanges: [],
    emitRowsSet: () => emit('rowsSet'),
    unmount: () => {
      api.rootElementRef = { current: null };
      root.isConnected = false;
      emit('unmount');
    },
    strictRemount: () => {
      api.rootElementRef = { current: null };
      emit('unmount');
      api.rootElementRef = { current: root };
      emit('rootMount');
    },
    listenerCount: () => Object.values(listeners).reduce((sum, set) => sum + set.size, 0),
  };
  const api: GridApi = {
    state: {
      filter: { filterModel: { items: [] }, filteredRowsLookup: {} },
      sorting: { sortModel: [] },
      rowGrouping: { model: [] },
      aggregation: { model: {} },
      pivoting: { active: false, model: { columns: [], rows: [], values: [] } },
      chartsIntegration: { activeChartId: '' },
      rows: { loading: false },
    },
    getAllColumns: () => grid.columns,
    getSortedRowIds: () => grid.ids,
    getRowNode: (id) =>
      grid.ids.includes(id) ? { type: grid.groups.has(id) ? 'group' : 'leaf' } : null,
    setRowSelectionModel: (model) => {
      grid.selected = [...model.ids];
    },
    setAggregationModel: (model) => {
      api.state.aggregation.model = model;
      for (const listener of [...listeners.aggregationModelChange]) listener();
    },
    setPivotActive: (next) => {
      const active = typeof next === 'function' ? next(api.state.pivoting.active) : next;
      grid.pivotChanges.push(active);
      api.state.pivoting.active = active;
      // The grid restores its rows on the next render.
      if (!active) setTimeout(grid.emitRowsSet, 5);
    },
    subscribeEvent: (event, handler) => {
      listeners[event].add(handler);
      return () => listeners[event].delete(handler);
    },
    rootElementRef: { current: root },
  };
  // The defaults @mui/x-data-grid-premium 9.18.0 fills in for every grid.
  const defaults = {
    disableColumnFilter: false,
    disableColumnSorting: false,
    disableRowGrouping: false,
    disableAggregation: false,
    disablePivoting: false,
    rowSelection: true,
    rowGroupingColumnMode: 'single',
  };
  Object.defineProperty(api, Symbol('mui.api_private'), {
    value: { rootProps: { ...defaults, ...rootProps } },
  });
  return { api, grid };
}

export const column = (field: string, extra: Omit<Column, 'field'> = {}): Column => ({
  field,
  ...extra,
});
