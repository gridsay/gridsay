'use client';

import { assistantColumn, useTableAssistant } from '@gridsay/tanstack-table/react';
import { useTable } from '@tanstack/react-table';
import { useState } from 'react';
import { orders } from '../src/orders';
import { columns, describeView, features, suggestions } from '../src/table';

const money = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
});

export default function OrdersPage() {
  const table = useTable({
    features,
    columns,
    data: orders,
    getRowId: (row) => row.id,
    // Lets the assistant filter and sort every column.
    defaultColumn: assistantColumn,
    // Groups the assistant makes show their orders at once and stay open after a later answer;
    // by default TanStack folds them whenever the grouping or the filters change.
    initialState: { expanded: true },
    autoResetExpanded: false,
  });
  const assistant = useTableAssistant(table, { url: '/api/tanstack-table' });
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(
    'Ask about these orders. Your next question can build on the last answer.',
  );
  const { canUndo, error } = assistant;
  const count = table.getFilteredRowModel().rows.length;
  const selected = Object.keys(table.state.rowSelection).length;

  async function ask() {
    const query = question.trim();
    if (!query || assistant.pending) return;
    if (await assistant.ask(query)) {
      setAnswer(describeView(table));
    }
  }

  return (
    <main>
      <header className="bar">
        <strong>Gridsay</strong>
        <span>TanStack Table demo</span>
        <span className="license">MIT · No licence key</span>
      </header>
      <section className="intro">
        <h1>Orders</h1>
        <p>Find the orders you need. Just ask.</p>
      </section>
      <section className="assistant" aria-label="Ask about orders">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
          <label htmlFor="question">Question</label>
          <div className="input-row">
            <input
              id="question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              readOnly={assistant.pending}
              placeholder="Orders from Germany over €500, biggest first"
              maxLength={8000}
            />
            <button type="submit" disabled={assistant.pending || !question.trim()}>
              {assistant.pending ? 'Asking…' : 'Ask'}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={assistant.pending || !canUndo}
              onClick={() => {
                if (assistant.undo()) {
                  setAnswer('Undone. The previous view is restored.');
                }
              }}
            >
              Undo
            </button>
          </div>
        </form>
        <p data-testid="answer" role="status" className={error ? 'error' : 'answer'}>
          {assistant.pending
            ? 'Reading the table…'
            : error
              ? `Nothing changed. ${error.message}`
              : answer}
        </p>
        <details>
          <summary>Try a question</summary>
          <div className="suggestions">
            {suggestions.map((text) => (
              <button
                type="button"
                className="secondary"
                key={text}
                disabled={assistant.pending}
                onClick={() => setQuestion(text)}
              >
                {text}
              </button>
            ))}
          </div>
          <dl className="filter-ideas">
            <dt>Text</dt>
            <dd>
              Contains / does not contain, equals / does not equal, starts / ends with, empty / not
              empty, or one of several values.
            </dd>
            <dt>Numbers</dt>
            <dd>
              Equal / not equal, greater / less than (including at least / at most), empty / not
              empty, or one of several values.
            </dd>
            <dt>Dates</dt>
            <dd>
              On / not on, before / after (including on or before / after), or empty / not empty.
            </dd>
            <dt>Status</dt>
            <dd>Is / is not, or one of Processing, Shipped, Delivered and Cancelled.</dd>
            <dt>Paid</dt>
            <dd>Yes or no. Combine conditions with “and” or “or”.</dd>
          </dl>
        </details>
      </section>
      <section aria-label="Orders table">
        <div className="table-bar">
          <p data-testid="row-count">
            {count} of {orders.length} orders
          </p>
          <p data-testid="selected-count">{selected} selected</p>
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users must be able to scroll the table. */}
        <section className="table-scroll" tabIndex={0} aria-label="Scrollable orders">
          <table>
            <caption>Generated orders · November 2026 · amounts in EUR</caption>
            <thead>
              <tr>
                <th scope="col">Select</th>
                {table.getAllLeafColumns().map((column) => {
                  const direction = column.getIsSorted();
                  return (
                    <th
                      scope="col"
                      key={column.id}
                      aria-sort={
                        direction === 'asc'
                          ? 'ascending'
                          : direction === 'desc'
                            ? 'descending'
                            : 'none'
                      }
                    >
                      <button
                        type="button"
                        className="sort"
                        disabled={assistant.pending}
                        onClick={() => column.toggleSorting()}
                      >
                        {String(column.columnDef.header)}
                        {direction ? ` (${direction})` : ''}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) =>
                row.getIsGrouped() ? (
                  <tr key={row.id} data-group={String(row.groupingValue)} className="group">
                    <th colSpan={11} scope="rowgroup">
                      <button
                        type="button"
                        className="sort"
                        aria-expanded={row.getIsExpanded()}
                        onClick={() => row.toggleExpanded()}
                      >
                        {row.getIsExpanded() ? 'Collapse' : 'Expand'} {String(row.groupingValue)} ·{' '}
                        {row.getLeafRows().length} orders
                      </button>
                    </th>
                  </tr>
                ) : (
                  <tr key={row.id} data-order-id={row.id} data-selected={row.getIsSelected()}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.id}`}
                        checked={row.getIsSelected()}
                        disabled={assistant.pending}
                        onChange={() => row.toggleSelected()}
                      />
                    </td>
                    {table.getAllLeafColumns().map((column) => {
                      const id = column.id;
                      const value = row.getValue(id);
                      return (
                        <td
                          key={id}
                          data-column={id}
                          className={id === 'amount' || id === 'quantity' ? 'number' : undefined}
                        >
                          {id === 'amount' && typeof value === 'number'
                            ? money.format(value)
                            : typeof value === 'boolean'
                              ? value
                                ? 'Yes'
                                : 'No'
                              : String(value ?? '')}
                        </td>
                      );
                    })}
                  </tr>
                ),
              )}
            </tbody>
          </table>
          {count === 0 && <p className="empty">No orders match. Try another question or Undo.</p>}
        </section>
      </section>
      <footer>
        Filters, sorting, groups and selection are applied to this table. Charts, pivots and totals
        are not available.
      </footer>
    </main>
  );
}
