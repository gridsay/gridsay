import type { ColDef, StructuredSchemaParams, ValueFormatterParams } from 'ag-grid-community';
import { themeQuartz } from 'ag-grid-community';
import type { Deal } from './deals';

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** How a value of each column reads, in the grid and in the panel's lines. */
export function formatValue(colId: string, value: string): string {
  const n = Number(value);
  if (colId === 'arr' && Number.isFinite(n)) return usd.format(n);
  if (colId === 'seats' && Number.isFinite(n)) return whole.format(n);
  if (colId === 'discount' && Number.isFinite(n)) return `${Math.round(n * 10) / 10}%`;
  return value;
}

const formatted = (params: ValueFormatterParams<Deal>) =>
  params.value === null || params.value === undefined
    ? ''
    : formatValue(
        // A pivot's result columns format like the column they total.
        params.colDef.pivotValueColumn?.getColId() ?? params.column.getColId(),
        String(params.value),
      );

const category: ColDef<Deal> = {
  filter: 'agSetColumnFilter',
  enableRowGroup: true,
  enablePivot: true,
};
const measure: ColDef<Deal> = {
  filter: 'agNumberColumnFilter',
  enableValue: true,
  type: 'rightAligned',
  valueFormatter: formatted,
};

export const columnDefs: ColDef<Deal>[] = [
  {
    field: 'account',
    headerName: 'Account',
    filter: 'agTextColumnFilter',
    minWidth: 150,
    flex: 1.4,
  },
  { field: 'owner', headerName: 'Owner', ...category, minWidth: 128 },
  { field: 'stage', headerName: 'Stage', ...category, minWidth: 112 },
  { field: 'arr', headerName: 'ARR', ...measure, minWidth: 120 },
  { field: 'plan', headerName: 'Plan', ...category, minWidth: 104 },
  { field: 'region', headerName: 'Region', ...category, minWidth: 88 },
  { field: 'country', headerName: 'Country', ...category, minWidth: 120, hide: true },
  { field: 'industry', headerName: 'Industry', ...category, minWidth: 112 },
  { field: 'seats', headerName: 'Seats', ...measure, minWidth: 80 },
  { field: 'discount', headerName: 'Discount', ...measure, minWidth: 96, hide: true },
  {
    field: 'closeDate',
    headerName: 'Close date',
    filter: 'agDateColumnFilter',
    cellDataType: 'dateString',
    cellClass: 'gs-num',
    minWidth: 120,
  },
];

export const defaultColDef: ColDef<Deal> = {
  flex: 1,
  sortable: true,
  resizable: true,
  // Quiet headers; the column menu opens on right-click.
  suppressHeaderFilterButton: true,
  suppressHeaderMenuButton: true,
};

export const autoGroupColumnDef: ColDef<Deal> = { headerName: 'Group', minWidth: 220 };

export function headerName(colId: string): string {
  return columnDefs.find((c) => c.field === colId)?.headerName ?? colId;
}

/** What the model is told about the columns, beyond what the grid says itself. */
export const schemaParams: StructuredSchemaParams = {
  columns: {
    account: { description: 'Customer company name' },
    owner: { description: 'Sales rep who owns the deal', includeSetValues: true },
    region: { includeSetValues: true },
    country: { includeSetValues: true },
    industry: { includeSetValues: true },
    plan: { description: 'Product plan, smallest to largest', includeSetValues: true },
    stage: {
      description:
        'Discovery, Proposal and Negotiation are open deals; Closed won and Closed lost are closed',
      includeSetValues: true,
    },
    seats: { description: 'Licensed seats' },
    discount: { description: 'Percent off list price, 0 to 30' },
    arr: { description: 'Annual recurring revenue in US dollars' },
    closeDate: {
      description: 'Expected close date for open deals, actual close date for closed ones',
    },
  },
};

// Paper and ink from the page's tokens, so the grid follows the page into dark mode.
export const theme = themeQuartz.withParams({
  backgroundColor: 'var(--gs-paper)',
  foregroundColor: 'var(--gs-ink)',
  textColor: 'var(--gs-ink)',
  subtleTextColor: 'var(--gs-ink-3)',
  accentColor: 'var(--gs-ink)',
  chromeBackgroundColor: 'var(--gs-paper-sunk)',
  borderColor: 'var(--gs-rule)',
  browserColorScheme: 'inherit',
  fontFamily: 'var(--gs-font-sans)',
  fontSize: 14,
  headerBackgroundColor: 'var(--gs-paper)',
  headerTextColor: 'var(--gs-ink-2)',
  headerFontFamily: 'var(--gs-font-mono)',
  headerFontSize: 11,
  headerFontWeight: 500,
  headerHeight: 40,
  headerRowBorder: { width: 2, color: 'var(--gs-ink)' },
  headerColumnBorder: false,
  headerCellHoverBackgroundColor: 'var(--gs-paper-sunk)',
  rowHeight: 36,
  rowBorder: { color: 'var(--gs-rule)' },
  rowHoverColor: 'var(--gs-paper-sunk)',
  oddRowBackgroundColor: 'var(--gs-paper)',
  selectedRowBackgroundColor: 'var(--gs-paper-sunk)',
  columnBorder: false,
  wrapperBorder: false,
  wrapperBorderRadius: 0,
  borderRadius: 2,
  inputFocusBorder: { color: 'var(--gs-ink)' },
  iconSize: 14,
  spacing: 7,
  cellHorizontalPaddingScale: 0.8,
});
