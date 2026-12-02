/** The part of AG Grid's `Column` the helper reads. */
export type AgGridColumn = { isAllowRowGroup(): boolean; isAllowPivot(): boolean };

/** What the grid may leave out of the schema (`getStructuredSchema`, AG Grid 36.x). */
export type StructuredSchemaFeature =
  | 'aggregation'
  | 'filter'
  | 'sort'
  | 'pivot'
  | 'columnVisibility'
  | 'columnSizing'
  | 'rowGroup';

/** Passed as it is to `getStructuredSchema`. */
export type StructuredSchemaParams = {
  exclude?: StructuredSchemaFeature[];
  /** Keyed by column id. Descriptions and set values reach the server and the model. */
  columns?: Record<string, { description?: string; includeSetValues?: boolean }>;
};

/**
 * The part of AG Grid's `GridApi` the helper uses, described by shape so the package imports
 * nothing from AG. The grid's own `GridApi` fits it; register AiToolkitModule and GridStateModule.
 */
export type AgGridApi = {
  getStructuredSchema(params?: StructuredSchemaParams): unknown;
  /** Read in pivot mode, for the columns the grid has and what each still allows. */
  getColumn(key: string): AgGridColumn | null;
  getState(): unknown;
  setState(state: Record<string, unknown>, propertiesToIgnore?: string[]): void;
};
