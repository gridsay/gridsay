// The parts of the Gridsay wire contract the client packages send and read.
// They follow what https://api.gridsay.com accepts on /api/v1/datagrid/prompt and /api/v1/aggrid/prompt.

/** One entry of the JSON-stringified `context` of a prompt request. */
export type ColumnContext = {
  field: string;
  description?: string | null;
  examples?: unknown[];
  type?: string;
  allowedOperators?: string[];
  /** Present on pivot-only columns derived from another column, such as the year of a date. */
  derivedFrom?: string;
  [key: string]: unknown;
};

/**
 * What a question may change, one entry per ability. An entry left out follows your key; `false`
 * switches the ability off; `true` asks for one your key allows only when asked. The key's Off
 * always wins, and an ability the table cannot use is unaffected.
 */
export type Features = {
  filtering?: boolean | undefined;
  sorting?: boolean | undefined;
  grouping?: boolean | undefined;
  aggregation?: boolean | undefined;
  pivoting?: boolean | undefined;
  selection?: boolean | undefined;
  charts?: boolean | undefined;
  columnVisibility?: boolean | undefined;
};

export type PromptOptions = {
  /** Store counters only, never the query or the response. */
  privateMode?: boolean;
  additionalContext?: string;
  metadata?: {
    /** Your id for the end user. Used to count monthly active users. */
    referenceId?: string;
  };
  /** The entries set to `true` or `false`; left out when there are none. */
  features?: Features;
};

export type AggregationFunction = 'avg' | 'sum' | 'min' | 'max' | 'size';

export type ColumnSort = { column: string; direction: 'asc' | 'desc' };

export type FilterValue = string | number | boolean | string[] | number[];

export type ColumnFilter = { column: string; operator: string; value: FilterValue };

export type Aggregation = Record<string, AggregationFunction>;

/** Either a complete pivot model or `{}`. */
export type Pivoting =
  | { columns: ColumnSort[]; rows: string[]; values: Aggregation[] }
  | Record<string, never>;

export type Chart = { dimensions: string[]; values: string[] };

/** The grid state a prompt resolves to. Every key is always present. */
export type GridState = {
  /** -1 clears selection; a positive N selects the first N visible rows. */
  select: number;
  filters: ColumnFilter[];
  filterOperator?: 'and' | 'or';
  aggregation: Aggregation;
  sorting: ColumnSort[];
  grouping: { column: string }[];
  pivoting: Pivoting;
  chart: Chart | null;
};

export type GridFeature =
  | 'filtering'
  | 'sorting'
  | 'grouping'
  | 'aggregation'
  | 'pivoting'
  | 'selection'
  | 'charts';

/** What one column does not allow. A flag left out means "no restriction". */
export type GridColumnLimits = {
  filterable?: boolean;
  sortable?: boolean;
  groupable?: boolean;
  pivotable?: boolean;
  aggregable?: boolean;
  /** `false`: a question cannot show or hide this column. Left out means it can. */
  hideable?: boolean;
  /** The only aggregation functions this column accepts. */
  aggregationFunctions?: string[];
  /** A singleSelect's options: the stored value and the label the user sees. */
  options?: { value: string | number; label: string }[];
};

/** What the grid can do and what it shows when the prompt is sent. */
export type GridSnapshot = {
  /** The table library that sent the request. Left out means the MUI X Data Grid. */
  table?: 'mui-x' | 'tanstack-table';
  /** Optional answer fields this package applies. The only one today is `'hiddenColumns'`. */
  accepts?: string[];
  /** Features switched off for the whole grid, or not installed (charts). */
  disabled?: GridFeature[];
  /** Keyed by column field. Only columns with a restriction or options are listed. */
  columns?: Record<string, GridColumnLimits>;
  /** The grid's current state, in the shape of the answer. A key left out means that part is empty. */
  state?: Partial<Omit<GridState, 'select' | 'chart'>> & {
    /** The described columns that are hidden now, in column order. Left out means none. */
    hiddenColumns?: string[];
  };
};

export type PromptRequest = {
  query: string;
  /** JSON string of `ColumnContext[]`. */
  context: string;
  conversationId?: string | null;
  options?: PromptOptions | null;
  grid?: GridSnapshot;
};

export type PromptData = GridState & {
  conversationId: string;
  /**
   * Present only when the request accepted it and the answer changes which columns are hidden:
   * every described column that is hidden after the answer. `[]` means none.
   */
  hiddenColumns?: string[];
};

export type AgGridPromptRequest = {
  query: string;
  /** `api.getStructuredSchema()`: the JSON Schema of the state this grid accepts. */
  schema: Record<string, unknown>;
  /** `api.getState()`: what the grid shows now. */
  state?: Record<string, unknown>;
  conversationId?: string | null;
  options?: PromptOptions | null;
};

export type AgGridPromptData = {
  /** Applied with `api.setState(gridState, propertiesToIgnore)`. */
  gridState: Record<string, unknown>;
  /** State keys the answer leaves as they are. */
  propertiesToIgnore: string[];
  /** One sentence for the user on what changed. */
  explanation: string;
  conversationId: string;
};
