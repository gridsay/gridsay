// Turns the state an answer applied into short lines for the panel: one per change, keyword first.

export type Kind = 'filter' | 'sort' | 'group' | 'pivot' | 'columns';
export type Line = { kind: Kind; keyword: string; text: string };

const OPERATORS: Record<string, string> = {
  equals: '=',
  notEqual: '≠',
  greaterThan: '>',
  greaterThanOrEqual: '≥',
  lessThan: '<',
  lessThanOrEqual: '≤',
  inRange: 'between',
  contains: 'contains',
  notContains: 'excludes',
  startsWith: 'starts with',
  endsWith: 'ends with',
  blank: 'is empty',
  notBlank: 'is not empty',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

function value(raw: unknown, colId: string, format: (colId: string, v: string) => string) {
  const text = str(raw);
  if (!text) return '';
  // Date filters carry a time ("2026-01-01 00:00:00"); the day is enough.
  return format(colId, /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text);
}

function condition(
  model: Record<string, unknown>,
  colId: string,
  format: (colId: string, v: string) => string,
): string {
  const type = str(model.type);
  const op = OPERATORS[type] ?? type;
  const from = value(model.filter ?? model.dateFrom, colId, format);
  const to = value(model.filterTo ?? model.dateTo, colId, format);
  if (type === 'inRange') return `${op} ${from} and ${to}`;
  return from ? `${op} ${from}` : op;
}

export function describeChanges(
  gridState: Record<string, unknown>,
  headerName: (colId: string) => string,
  format: (colId: string, value: string) => string,
): Line[] {
  const lines: Line[] = [];
  const names = (ids: unknown) =>
    list(ids)
      .map((id) => headerName(str(id)))
      .join(', ');

  if ('filter' in gridState) {
    const filterModel = isRecord(gridState.filter) ? gridState.filter.filterModel : undefined;
    const entries = Object.entries(isRecord(filterModel) ? filterModel : {}).filter(
      (entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]),
    );
    if (!entries.length) lines.push({ kind: 'filter', keyword: 'filter', text: 'none' });
    for (const [colId, model] of entries) {
      let text: string;
      if (model.filterType === 'set') {
        text = `in ${list(model.values).map(str).join(', ')}`;
      } else if (Array.isArray(model.conditions)) {
        const join = ` ${str(model.operator).toLowerCase() || 'and'} `;
        // AG's schema asks for exactly two conditions, so one condition arrives written twice.
        const conditions = model.conditions
          .filter(isRecord)
          .map((c) => condition(c, colId, format));
        text = [...new Set(conditions)].join(join);
      } else {
        text = condition(model, colId, format);
      }
      lines.push({ kind: 'filter', keyword: 'filter', text: `${headerName(colId)} ${text}` });
    }
  }

  if ('sort' in gridState) {
    const sortModel = isRecord(gridState.sort) ? list(gridState.sort.sortModel) : [];
    const sorts = sortModel
      .filter(isRecord)
      .map((s) => `${headerName(str(s.colId))} ${s.sort === 'desc' ? '↓' : '↑'}`);
    lines.push({ kind: 'sort', keyword: 'sort', text: sorts.join(', ') || 'none' });
  }

  if ('rowGroup' in gridState) {
    const ids = isRecord(gridState.rowGroup) ? gridState.rowGroup.groupColIds : [];
    lines.push({ kind: 'group', keyword: 'group', text: names(ids) || 'none' });
  }

  if ('aggregation' in gridState) {
    const model = isRecord(gridState.aggregation)
      ? list(gridState.aggregation.aggregationModel)
      : [];
    const text = model
      .filter(isRecord)
      .map((a) => `${str(a.aggFunc)} ${headerName(str(a.colId))}`)
      .join(', ');
    lines.push({ kind: 'group', keyword: 'total', text: text || 'none' });
  }

  if ('pivot' in gridState) {
    const pivot = isRecord(gridState.pivot) ? gridState.pivot : {};
    const text = pivot.pivotMode === true ? names(pivot.pivotColIds) || 'on' : 'off';
    lines.push({ kind: 'pivot', keyword: 'pivot', text });
  }

  if ('columnVisibility' in gridState) {
    const ids = isRecord(gridState.columnVisibility) ? gridState.columnVisibility.hiddenColIds : [];
    lines.push({ kind: 'columns', keyword: 'hide', text: names(ids) || 'none' });
  }

  return lines;
}
