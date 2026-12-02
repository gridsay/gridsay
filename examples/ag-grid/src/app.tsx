import { type AgGridAssistant, createAgGridAssistant } from '@gridsay/ag-grid';
import type { GridApi, GridReadyEvent, GridState } from 'ag-grid-community';
import { AllEnterpriseModule, LicenseManager } from 'ag-grid-enterprise';
import { AgGridProvider, AgGridReact } from 'ag-grid-react';
import { type FormEvent, type KeyboardEvent, useCallback, useRef, useState } from 'react';
import { type Deal, deals } from './deals';
import { describeChanges, type Line } from './describe';
import {
  autoGroupColumnDef,
  columnDefs,
  defaultColDef,
  formatValue,
  headerName,
  schemaParams,
  theme,
} from './grid-config';

// Optional. Without your own AG Grid Enterprise licence the grid shows AG Grid's watermark.
const licenseKey = process.env.NEXT_PUBLIC_AG_GRID_LICENSE_KEY;
if (licenseKey) LicenseManager.setLicenseKey(licenseKey);

type Entry = {
  id: number;
  question: string;
  /** The sentence that came back, or why nothing changed. */
  text: string;
  /** What the grid now shows differently; empty when nothing changed. */
  lines: Line[];
  ms: number;
  undone?: boolean;
};

const SUGGESTIONS = [
  'Open Enterprise deals in EMEA, biggest first',
  'Total ARR by owner',
  'Show the country column',
];

const FEATURES = [
  'filter',
  'sort',
  'rowGroup',
  'aggregation',
  'pivot',
  'columnVisibility',
] as const;

/** The sections an answer changed, as the grid now has them; a cleared section is empty. */
function changedSections(before: GridState, after: GridState): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const key of FEATURES) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed[key] = after[key] ?? {};
  }
  return changed;
}

function Mark() {
  return (
    <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
      <path fill="var(--gs-ink)" d="M0 0H16V2H2V14H14V9H7V7H16V16H0Z" />
      <path fill="var(--gs-mark-cell)" d="M7 10H13V13H7Z" />
    </svg>
  );
}

function ThemeToggle() {
  const [mode, setMode] = useState(() => {
    const requested = new URLSearchParams(location.search).get('mode');
    const initial =
      requested === 'dark' || requested === 'light'
        ? requested
        : matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    document.documentElement.dataset.mode = initial;
    return initial;
  });
  const next = mode === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="btn btn-quiet btn-sm"
      aria-label={`Switch to ${next} theme`}
      onClick={() => {
        document.documentElement.dataset.mode = next;
        setMode(next);
      }}
    >
      {next === 'dark' ? 'Dark' : 'Light'}
    </button>
  );
}

function Lines({ lines }: { lines: Line[] }) {
  return (
    <ul className="lines">
      {lines.map((line) => (
        <li key={`${line.keyword} ${line.text}`} className="gs-ret" data-gs-kind={line.kind}>
          <code>
            <b>{line.keyword}</b>
            <span>{line.text}</span>
          </code>
        </li>
      ))}
    </ul>
  );
}

function Answer({ entry }: { entry: Entry }) {
  return (
    <div className="answer-body">
      <p className="question">{entry.question}</p>
      {entry.undone ? (
        <p className="sentence">Undone. The grid is back to how it was before this answer.</p>
      ) : entry.lines.length ? (
        <>
          <p className="sentence">{entry.text}</p>
          <Lines lines={entry.lines} />
        </>
      ) : (
        <div className="unchanged">
          <span className="gs-flag">Nothing changed</span>
          <p className="sentence">{entry.text}</p>
        </div>
      )}
    </div>
  );
}

export function App() {
  const assistant = useRef<AgGridAssistant | null>(null);
  const api = useRef<GridApi<Deal> | null>(null);
  const nextId = useRef(1);
  const input = useRef<HTMLTextAreaElement>(null);
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [shown, setShown] = useState(deals.length);

  const onGridReady = useCallback((event: GridReadyEvent<Deal>) => {
    api.current = event.api;
    const grid = event.api;
    assistant.current = createAgGridAssistant(grid, {
      url: '/api/ag-grid',
      schema: schemaParams,
    });
  }, []);

  const onModelUpdated = useCallback(() => {
    let count = 0;
    api.current?.forEachNodeAfterFilter((node) => {
      if (node.data) count++;
    });
    setShown(count);
  }, []);

  async function submit(text: string) {
    const query = text.trim();
    const grid = api.current;
    if (!query || pending || !grid || !assistant.current) return;
    setPending(query);
    const before = grid.getState();
    const started = performance.now();
    let entry: Omit<Entry, 'id' | 'ms'>;
    try {
      const sentence = await assistant.current.ask(query);
      const lines = describeChanges(
        changedSections(before, grid.getState()),
        headerName,
        formatValue,
      );
      entry = { question: query, text: sentence, lines };
      if (lines.length) setCanUndo(true);
      setQuestion('');
    } catch (error) {
      entry = {
        question: query,
        text: error instanceof Error ? error.message : String(error),
        lines: [],
      };
    }
    const ms = performance.now() - started;
    setEntries((all) => [...all, { ...entry, id: nextId.current++, ms }]);
    setPending(null);
    input.current?.focus();
  }

  async function undo() {
    if (!(await assistant.current?.undo())) return;
    setCanUndo(false);
    setEntries((all) => {
      const index = all.findLastIndex((e) => e.lines.length > 0 && !e.undone);
      return all.map((e, i) => (i === index ? { ...e, undone: true } : e));
    });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit(question);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit(question);
    }
  }

  const latest = entries.at(-1);
  const earlier = entries.slice(0, -1).reverse().slice(0, 5);

  return (
    <div className="app">
      <header className="bar">
        <div className="brand">
          <Mark />
          <span className="wordmark">gridsay</span>
          <span className="divider" aria-hidden="true" />
          <span className="label">AG Grid demo</span>
        </div>
        <div className="bar-end">
          <span className="badge badge-neutral">Early access</span>
          <ThemeToggle />
        </div>
      </header>

      <main className="stage">
        <section className="table" aria-label="Deals">
          <div className="table-head">
            <h1>Pipeline</h1>
            <p className="count" data-testid="row-count">
              {shown === deals.length
                ? `${deals.length} deals`
                : `${shown} of ${deals.length} deals`}
            </p>
          </div>
          <div className="grid">
            <AgGridProvider modules={[AllEnterpriseModule]}>
              <AgGridReact<Deal>
                theme={theme}
                rowData={deals}
                columnDefs={columnDefs}
                defaultColDef={defaultColDef}
                autoGroupColumnDef={autoGroupColumnDef}
                getRowId={(params) => params.data.id}
                rowGroupPanelShow="onlyWhenGrouping"
                onGridReady={onGridReady}
                onModelUpdated={onModelUpdated}
              />
            </AgGridProvider>
          </div>
        </section>

        <aside className="ask" aria-label="Ask the grid">
          <div className="ask-head">
            <span className="label">Ask the grid</span>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={undo}
              disabled={!canUndo || pending !== null}
            >
              Undo
            </button>
          </div>

          <form className="ask-form" onSubmit={onSubmit}>
            <textarea
              ref={input}
              className="input"
              rows={3}
              value={question}
              placeholder="Ask about these deals…"
              aria-label="Question"
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={onKeyDown}
              readOnly={pending !== null}
            />
            <div className="ask-actions">
              <span className="hint">Enter to ask</span>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={pending !== null || !question.trim()}
              >
                {pending ? 'Asking…' : 'Ask'}
              </button>
            </div>
            <div className={pending ? 'progress is-on' : 'progress'} aria-hidden="true" />
          </form>

          <section className="answer" aria-live="polite" data-testid="answer">
            {pending ? (
              <div className="answer-body">
                <p className="question">{pending}</p>
                <p className="working">Reading the grid…</p>
              </div>
            ) : latest ? (
              <Answer entry={latest} />
            ) : (
              <div className="suggestions">
                <p className="hint">Try</p>
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="suggestion"
                    onClick={() => setQuestion(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </section>

          {earlier.length > 0 && (
            <section className="history">
              <p className="label">Earlier</p>
              <ol>
                {earlier.map((e) => (
                  <li key={e.id} className={e.undone ? 'is-undone' : undefined}>
                    <p className="question">{e.question}</p>
                    <p className="history-text">
                      {e.undone ? 'Undone. ' : ''}
                      {e.text}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <footer className="ask-foot">
            <span>Answered by Gridsay</span>
            {latest && !pending && <span>{(latest.ms / 1000).toFixed(1)} s</span>}
          </footer>
        </aside>
      </main>
    </div>
  );
}
