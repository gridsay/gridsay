/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PromptData, PromptRequest } from '@gridsay/core';
import { constructTable, createColumnHelper } from '@tanstack/table-core';
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import * as helper from './index';
import {
  assistantColumn,
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED_CODE,
  createTableAssistant,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  NOT_JSON_CODE,
  RESET_CODE,
  type TableAssistantOptions,
  UNAUTHENTICATED_USER,
  UNEXPECTED_ERROR_CODE,
} from './index';
import { column, features, makeTable, type Row, withoutHiding } from './test-table';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const readme = read('../README.md');
const exampleReadme = read('../../../examples/tanstack-table/README.md');
const squash = (text: string) => text.replace(/\s+/g, ' ');

/** The only places a README may send a reader, and the one API address its code may name. */
const LINKS = [
  'https://gridsay.com/features#status',
  'https://gridsay.com/product/tanstack-table',
  'https://gridsay.com/docs/tanstack-table',
  'https://github.com/gridsay/gridsay/tree/main/examples/tanstack-table',
];
const ENDPOINT = 'https://api.gridsay.com/api/v1/datagrid/prompt';

const blocks = [...readme.matchAll(/```(\w*)\n([\s\S]*?)```/g)].map((match) => ({
  lang: match[1] ?? '',
  code: match[2] ?? '',
}));
const ofLang = (...langs: string[]) => blocks.filter((block) => langs.includes(block.lang));
const typed = ofLang('ts', 'tsx');

describe('code blocks', () => {
  test('every block names a language this test can parse', () => {
    for (const { lang } of blocks) expect(['sh', 'env', 'ts', 'tsx', 'js']).toContain(lang);
    expect(typed.length).toBeGreaterThanOrEqual(4);
    expect(typed.some((block) => block.code.includes('useTableAssistant('))).toBe(true);
    expect(typed.some((block) => block.code.includes('export async function POST'))).toBe(true);
    expect(ofLang('js', 'sh', 'env').length).toBeGreaterThanOrEqual(3);
  });

  test('an sh block is shell that parses, and the install line names the packages', () => {
    const dir = mkdtempSync(`${tmpdir()}/readme-sh-`);
    ofLang('sh').forEach(({ code }, i) => {
      const file = `${dir}/block-${i}.sh`;
      writeFileSync(file, code);
      const { status, stderr } = spawnSync('sh', ['-n', file], { encoding: 'utf8' });
      expect(status, stderr).toBe(0);
    });
    expect(ofLang('sh')[0]?.code.trim()).toBe(
      'npm install @gridsay/tanstack-table @tanstack/react-table@^9.3.1',
    );
  });

  test('an env block is KEY=value lines, and the route reads that key', () => {
    const [env] = ofLang('env');
    const lines = (env?.code ?? '').split('\n').filter((line) => line.trim() !== '');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^[A-Z][A-Z0-9_]*=\S+$/);
    const route = typed.find((block) => block.code.includes('export async function POST'));
    expect(route?.code).toContain(`process.env.${lines[0]?.split('=')[0]}`);
  });

  test('a js block is JavaScript: no TypeScript syntax, and it imports what exists', () => {
    const js = ofLang('js');
    expect(js.length).toBeGreaterThan(0);
    const dir = mkdtempSync(`${tmpdir()}/readme-js-`);
    js.forEach(({ code }, i) => {
      const file = `${dir}/block-${i}.mjs`;
      writeFileSync(file, code);
      const { status, stderr } = spawnSync(process.execPath, ['--check', file], {
        encoding: 'utf8',
      });
      expect(status, stderr).toBe(0);
      for (const match of code.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*'@gridsay\/tanstack-table'/g,
      )) {
        for (const name of (match[1] ?? '').split(',').map((part) => part.trim())) {
          expect(name in helper, `${name} is not exported by @gridsay/tanstack-table`).toBe(true);
        }
      }
    });
  });

  // The compiler reads declarations only (this package's source, TanStack Table, React and Node).
  test('a ts or tsx block compiles in strict mode against the helper and TanStack Table v9', () => {
    const pkg = fileURLToPath(new URL('../', import.meta.url));
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const tsc = join(
      dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
      'lib/tsc.js',
    );
    mkdirSync(join(pkg, 'node_modules'), { recursive: true });
    const dir = mkdtempSync(join(pkg, 'node_modules/.readme-'));
    try {
      const files = typed.map(({ lang, code }, i) => {
        const file = join(dir, `block-${i}.${lang}`);
        // `export {}` keeps each block a module, so that blocks do not share names.
        writeFileSync(file, `${code}\nexport {};\n`);
        return file;
      });
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'esnext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            lib: ['ES2022', 'DOM', 'DOM.Iterable'],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            types: ['node'],
            typeRoots: [join(root, 'node_modules/@types')],
            paths: {
              '@gridsay/tanstack-table': [join(pkg, 'src/index.ts')],
              '@gridsay/tanstack-table/react': [join(pkg, 'src/react.ts')],
            },
          },
          files,
        }),
      );
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [tsc, '-p', join(dir, 'tsconfig.json')],
        { encoding: 'utf8' },
      );
      expect(status, stdout + stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('server route', () => {
  const route = typed.find((block) => block.code.includes('export async function POST'));
  const compile = (replace?: [string, string]) => {
    let code = route?.code ?? '';
    if (replace) {
      expect(code).toContain(replace[0]);
      code = code.replace(...replace);
    }
    const js = stripTypeScriptTypes(
      code.replace('export async function POST', 'async function POST'),
    );
    return new Function(`${js}\nreturn POST;`)() as (request: Request) => Promise<Response>;
  };
  const request = () =>
    new Request('http://localhost/api/tanstack-table', { method: 'POST', body: '{"query":"q"}' });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test('refuses everyone as written with the sentence the helper shows, and never calls Gridsay', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const response = await compile()(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      ok: false,
      code: 'unauthenticated_user',
      message: UNAUTHENTICATED_USER,
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  test('the development-only check lets requests through under next dev and refuses elsewhere', async () => {
    const trial = typed.find((block) => block.code.includes('NODE_ENV'))?.code.trim() ?? '';
    const stub = /const isSignedIn = .*;/.exec(route?.code ?? '')?.[0] ?? '';
    expect(trial).toMatch(/^const isSignedIn = /);
    vi.stubEnv('GRIDSAY_SECRET_KEY', 'test-secret');
    const upstream = vi.fn(async () => Response.json({ ok: true }, { status: 201 }));
    vi.stubGlobal('fetch', upstream);
    vi.stubEnv('NODE_ENV', 'production');
    expect((await compile([stub, trial])(request())).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'development');
    expect((await compile([stub, trial])(request())).status).toBe(201);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  test('once the check passes, adds the secret key, refuses redirects and returns the answer', async () => {
    vi.stubEnv('GRIDSAY_SECRET_KEY', 'test-secret');
    const upstream = vi.fn(async () => Response.json({ ok: true }, { status: 201 }));
    vi.stubGlobal('fetch', upstream);
    const response = await compile([
      'async (_request: Request) => false',
      'async (_request: Request) => true',
    ])(request());
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"query":"q"}',
      redirect: 'error',
      headers: { 'x-api-key': 'test-secret' },
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true });
  });
});

const DATA: Row[] = [
  { id: 'a', name: 'Lamp', price: 30 },
  { id: 'b', name: 'Desk', price: 200 },
  { id: 'c', name: 'Chair', price: 90 },
];
const COLUMNS = [column('name', { header: 'Name' }), column('price', { header: 'Price' })];

const answer = (patch: Partial<PromptData> = {}): PromptData => ({
  conversationId: 'c1',
  select: -1,
  filters: [],
  aggregation: {},
  sorting: [],
  grouping: [],
  pivoting: {},
  chart: null,
  ...patch,
});
const json = (body: unknown, status = 200) => Response.json(body, { status });
const ok = (patch: Partial<PromptData> = {}) => json({ ok: true, data: answer(patch) }, 201);

type Sent = { url: string; init: RequestInit };
/** Stands in for the network: records each request and replies as the test says. */
function network(reply: (index: number) => Response | Promise<Response> = () => ok()) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), init });
    return reply(sent.length - 1);
  });
  return sent;
}
const bodyOf = (sent: Sent[], index = 0): PromptRequest =>
  JSON.parse(String(sent[index]?.init.body));
const headersOf = (sent: Sent[]) => new Headers(sent[0]?.init.headers);
const rejection = (promise: Promise<unknown>) => promise.catch((caught: unknown) => caught);
const sorting = (table: ReturnType<typeof makeTable>) => table.store.get().sorting;

async function askWith(options: Partial<TableAssistantOptions>) {
  const sent = network();
  await createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route', ...options }).ask('q');
  return sent;
}

/** Each option of the README's table, and what it does to the request. */
const optionChecks: Record<string, () => Promise<void>> = {
  url: async () => expect((await askWith({ url: '/mine' }))[0]?.url).toBe('/mine'),
  headers: async () =>
    expect(headersOf(await askWith({ headers: { 'x-mine': '1' } })).get('x-mine')).toBe('1'),
  publishableKey: async () =>
    expect(headersOf(await askWith({ publishableKey: 'pk' })).get('x-api-key')).toBe('pk'),
  getToken: async () =>
    expect(headersOf(await askWith({ getToken: () => 'token' })).get('authorization')).toBe(
      'Bearer token',
    ),
  additionalContext: async () =>
    expect(bodyOf(await askWith({ additionalContext: 'notes' })).options).toEqual({
      additionalContext: 'notes',
    }),
  privateMode: async () =>
    expect(bodyOf(await askWith({ privateMode: true })).options).toEqual({ privateMode: true }),
  referenceId: async () =>
    expect(bodyOf(await askWith({ referenceId: 'u1' })).options).toEqual({
      metadata: { referenceId: 'u1' },
    }),
  features: async () => {
    expect(bodyOf(await askWith({})).grid?.accepts).toBeUndefined();
    const on = await askWith({ features: { columnVisibility: true, charts: false } });
    expect(bodyOf(on).grid?.accepts).toEqual(['hiddenColumns']);
    expect(bodyOf(on).options).toEqual({ features: { columnVisibility: true, charts: false } });
  },
};

const section = (heading: string) => readme.split(`\n## ${heading}\n`)[1]?.split('\n## ')[0] ?? '';

describe('what the README says about the helper', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('its option table names exactly the options that exist, and each one works', async () => {
    const documented = [...section('Options').matchAll(/^\| ((?:`\w+`(?:, )?)+) \|/gm)].flatMap(
      (row) => [...(row[1] ?? '').matchAll(/`(\w+)`/g)].map((name) => name[1] ?? ''),
    );
    expect(new Set(documented)).toEqual(new Set(Object.keys(optionChecks)));
    for (const check of Object.values(optionChecks)) await check();
  });

  test('choosing what questions may change: the eight names, and what the example sends', async () => {
    const names = [
      ...section('Choosing what questions may change').matchAll(/^\| `(\w+)` \|/gm),
    ].map((match) => match[1]);
    expect(names).toEqual([
      'filtering',
      'sorting',
      'grouping',
      'aggregation',
      'pivoting',
      'selection',
      'charts',
      'columnVisibility',
    ]);
    const sent = network();
    const assistant = createTableAssistant(makeTable(DATA, COLUMNS), {
      url: '/route',
      features: { selection: false },
    });
    await assistant.ask('orders by country', { features: { grouping: true } });
    expect(bodyOf(sent).options).toEqual({ features: { selection: false, grouping: true } });
  });

  test('the hook list names exactly what the hook returns', () => {
    const documented = [...section('The hook').matchAll(/^- `(\w+)/gm)].map((match) => match[1]);
    const source = read('./react.ts').split('export type TableAssistantState = {')[1] ?? '';
    const returned = [...(source.split('\n};')[0] ?? '').matchAll(/^ {2}(\w+):/gm)].map(
      (match) => match[1],
    );
    expect(returned).toHaveLength(6);
    expect(documented).toEqual(returned);
  });

  test('a refusal and a failure reach the caller with status, code, retryAfter and detail', async () => {
    const failure = {
      ok: false,
      code: 'rate_limited',
      message: 'Busy.',
      retryAfter: 7,
      detail: 'Why.',
    };
    network(() => json(failure, 429));
    const error = await rejection(
      createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route' }).ask('q'),
    );
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({
      message: 'Busy.',
      status: 429,
      code: 'rate_limited',
      retryAfter: 7,
      detail: 'Why.',
    });
  });

  test('the gateway rows name the codes the README promises, and 401 is one code', async () => {
    const rows = section('Errors').split('What the helper itself reports')[0] ?? '';
    const codes = [...rows.matchAll(/^\| (\d{3}(?: or \d{3})?) `(\w+)`/gm)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(codes).toEqual([
      '400 invalid_request',
      '401 unauthenticated_user',
      '413 context_too_large',
      '422 query_not_understood',
      '429 rate_limited',
      '502 or 503 upstream_unavailable',
    ]);
    // Not signed in, from your route (a 401 with no code), from the helper, or from the gateway.
    network(() => json({ ok: false, message: UNAUTHENTICATED_USER }, 401));
    const refused = await rejection(
      createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route' }).ask('q'),
    );
    expect(refused).toMatchObject({
      status: 401,
      code: 'unauthenticated_user',
      message: UNAUTHENTICATED_USER,
    });
    const sent = network();
    const noToken = await rejection(
      createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route', getToken: () => '' }).ask(
        'q',
      ),
    );
    expect(noToken).toMatchObject({ code: 'unauthenticated_user', message: UNAUTHENTICATED_USER });
    expect((noToken as GridsayError).status).toBeUndefined();
    expect(sent).toHaveLength(0);
    // `getToken` may give null or undefined, sync or async, so an auth library's can be passed.
    for (const getToken of [() => null, () => undefined, async () => null, async () => undefined]) {
      const none = await rejection(
        createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route', getToken }).ask('q'),
      );
      expect(none).toMatchObject({ code: 'unauthenticated_user' });
    }
    expect(sent).toHaveLength(0);
    network(() =>
      json({ ok: false, code: 'unauthenticated_user', message: UNAUTHENTICATED_USER }, 401),
    );
    expect(
      await rejection(createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route' }).ask('q')),
    ).toMatchObject({ status: 401, code: 'unauthenticated_user' });
  });

  test('each code the helper reports arises as the README says, and the table lists exactly these', async () => {
    const listed = [
      ...(section('Errors').split('What the helper itself reports')[1] ?? '').matchAll(
        /^\| `(?!code`)(\w+)` \|/gm,
      ),
    ].map((match) => match[1]);
    expect(listed).toEqual([
      UNEXPECTED_ERROR_CODE,
      CONNECTION_FAILED_CODE,
      NOT_JSON_CODE,
      INVALID_ANSWER_CODE,
      CANNOT_APPLY_CODE,
      RESET_CODE,
    ]);
    expect(listed).toEqual([
      'unexpected_error',
      'connection_failed',
      'not_json',
      'invalid_answer',
      'cannot_apply',
      'reset',
    ]);
    const table = () => makeTable(DATA, COLUMNS);
    const fail = (options: Partial<TableAssistantOptions> = {}, target = table()) =>
      rejection(createTableAssistant(target, { url: '/route', ...options }).ask('q'));

    network();
    const thrown = new Error('boom');
    const unexpected = await fail({
      headers: () => {
        throw thrown;
      },
    });
    expect(unexpected).toMatchObject({ code: 'unexpected_error', message: INVALID_ANSWER });
    expect((unexpected as GridsayError).cause).toBe(thrown);

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    expect(await fail()).toMatchObject({ code: 'connection_failed' });

    network(() => new Response('<html>Not found</html>', { status: 404 }));
    expect(await fail()).toMatchObject({ code: 'not_json', status: 404 });

    network(() => ok({ conversationId: undefined } as unknown as Partial<PromptData>));
    expect(await fail()).toMatchObject({ code: 'invalid_answer', status: 201 });

    network(() => ok({ sorting: [{ column: 'total', direction: 'asc' }] }));
    const target = table();
    const cannot = await fail({}, target);
    expect(cannot).toMatchObject({ code: 'cannot_apply', detail: 'sorting: no column "total"' });
    expect(sorting(target)).toEqual([]);
  });

  test('reset starts a new conversation, keeps the table, and does not cancel a request sent', async () => {
    let release: (response: Response) => void = () => {};
    const sent = network((index) =>
      index === 1
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : ok({ conversationId: 'c7', sorting: [{ column: 'price', direction: 'desc' }] }),
    );
    const table = makeTable(DATA, COLUMNS);
    const assistant = createTableAssistant(table, { url: '/route' });
    await assistant.ask('dearest first');
    expect(assistant.canUndo).toBe(true);
    const view = sorting(table);

    const waiting = rejection(assistant.ask('now by name'));
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(bodyOf(sent, 1).conversationId).toBe('c7');
    assistant.reset();
    expect(assistant.canUndo).toBe(false);
    expect(assistant.undo()).toBe(false);
    expect(await waiting).toMatchObject({ code: 'reset' });
    // The request was sent, and nothing aborts it: its answer may still arrive and be charged.
    expect(sent[1]?.init.signal).toBeUndefined();
    release(ok({ sorting: [{ column: 'name', direction: 'asc' }] }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sorting(table)).toEqual(view);

    const next = network();
    await assistant.ask('again');
    expect(bodyOf(next).conversationId).toBeUndefined();
  });

  test('undo does nothing and canUndo is false while a question is pending', async () => {
    let release: (response: Response) => void = () => {};
    const sent = network((index) =>
      index === 1
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : ok({ sorting: [{ column: 'price', direction: 'desc' }] }),
    );
    const table = makeTable(DATA, COLUMNS);
    const assistant = createTableAssistant(table, { url: '/route' });
    await assistant.ask('dearest first');
    expect(assistant.canUndo).toBe(true);
    const view = sorting(table);

    const second = assistant.ask('now by name');
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(assistant.canUndo).toBe(false);
    expect(assistant.undo()).toBe(false);
    expect(sorting(table)).toEqual(view);
    release(ok({ sorting: [{ column: 'name', direction: 'asc' }] }));
    await second;
    expect(assistant.canUndo).toBe(true);
  });
});

describe('what the README says about the table', () => {
  afterEach(() => vi.unstubAllGlobals());

  const contextOf = (sent: Sent[]) => JSON.parse(bodyOf(sent).context) as { field: string }[];

  test('display columns are not sent, an accessor function takes a string header as its id', async () => {
    const sent = network();
    const helper = createColumnHelper<typeof features, Row>();
    const table = constructTable({
      features,
      columns: [
        helper.accessor((row) => row.name, { id: 'name' }),
        helper.accessor((row) => row.price, { header: 'Unit price' }),
        helper.display({ id: 'actions', header: 'Actions' }),
      ],
      data: DATA,
      getRowId: (row) => row.id,
      defaultColumn: assistantColumn,
    });
    await createTableAssistant(table, { url: '/route' }).ask('q');
    expect(contextOf(sent).map((entry) => entry.field)).toEqual(['name', 'Unit price']);
  });

  test('a table that filters on its server, or a column with its own filter, is reported as left alone', async () => {
    const manual = network();
    await createTableAssistant(makeTable(DATA, COLUMNS, { manualFiltering: true }), {
      url: '/route',
    }).ask('q');
    expect(bodyOf(manual).grid?.disabled).toContain('filtering');

    const own = network();
    const owned = makeTable(DATA, [
      column('name', { header: 'Name' }),
      column('price', { header: 'Price', filterFn: 'includesString' }),
    ]);
    await createTableAssistant(owned, { url: '/route' }).ask('q');
    expect(bodyOf(own).grid?.columns).toEqual({ price: { filterable: false } });

    const off = network();
    const switched = makeTable(DATA, [
      column('name', { enableColumnFilter: false }),
      column('price', { enableSorting: false, enableGrouping: false }),
    ]);
    await createTableAssistant(switched, { url: '/route' }).ask('q');
    expect(bodyOf(off).grid?.columns).toEqual({
      name: { filterable: false },
      price: { sortable: false, groupable: false },
    });
  });

  test('totals, pivots and charts are always reported as switched off', async () => {
    const sent = network();
    await createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route' }).ask('q');
    expect(bodyOf(sent).grid?.disabled).toEqual(
      expect.arrayContaining(['aggregation', 'pivoting', 'charts']),
    );
  });

  test('example values are sent only when you set them', async () => {
    const without = network();
    await createTableAssistant(makeTable(DATA, COLUMNS), { url: '/route' }).ask('q');
    expect(JSON.stringify(contextOf(without))).not.toContain('examples');
    const rows = network();
    const set = makeTable(DATA, [column('name', { meta: { assistant: { examples: true } } })]);
    await createTableAssistant(set, { url: '/route' }).ask('q');
    expect(JSON.parse(bodyOf(rows).context)[0].examples).toEqual(['Lamp', 'Desk', 'Chair']);
    const cells = JSON.stringify(bodyOf(without));
    for (const row of DATA) expect(cells).not.toContain(String(row.name));
  });

  test('hidden columns are off unless switched on, need columnVisibilityFeature, and enableHiding: false keeps a column as it is', async () => {
    const text = squash(section('What an answer changes'));
    const on = 'features: { columnVisibility: true }';
    expect(text).toContain(
      `| Hidden columns | \`${on}\` on the page or question, \`columnVisibilityFeature\`, and a column that can hide |`,
    );
    expect(text).toContain(`- **Hidden columns** are off unless you switch them on: \`${on}\``);
    expect(text).toContain('A column with `enableHiding: false` stays shown or hidden as it is');
    expect(text).toContain(
      '"Show all columns" shows every column the assistant sees that can hide',
    );
    expect(text).not.toMatch(/automatic/i);

    const without = network();
    const plain = constructTable({
      features: withoutHiding,
      columns: [{ id: 'name', accessorFn: (row: Row) => row.name }],
      data: DATA,
      getRowId: (row) => row.id,
    });
    await createTableAssistant(plain, { url: '/route', features: { columnVisibility: true } }).ask(
      'q',
    );
    expect(bodyOf(without).grid?.accepts).toBeUndefined();

    const sent = network(() => ok({ hiddenColumns: ['name'] }));
    const table = makeTable(DATA, [column('name', { enableHiding: false }), column('price')], {
      initialState: { columnVisibility: { name: false, price: false } },
    });
    const assistant = createTableAssistant(table, {
      url: '/route',
      features: { columnVisibility: true },
    });
    await assistant.ask('show all columns');
    expect(bodyOf(sent).grid).toMatchObject({
      accepts: ['hiddenColumns'],
      columns: { name: { hideable: false } },
      state: { hiddenColumns: ['name', 'price'] },
    });
    expect(table.store.get().columnVisibility).toEqual({ name: false });
  });

  test('an answer clears the search box, which is a global filter', async () => {
    network(() => ok({ filters: [{ column: 'name', operator: 'contains', value: 'a' }] }));
    const table = makeTable(DATA, COLUMNS);
    table.setGlobalFilter('desk');
    await createTableAssistant(table, { url: '/route' }).ask('q');
    expect(table.store.get().globalFilter).toBeUndefined();
  });
});

describe('what the README must say, and must not', () => {
  const STATUS_WORD = /\b(alpha|beta|early[- ]access|first public release|served)\b/i;
  const pkg = JSON.parse(read('../package.json')) as {
    description: string;
    peerDependencies: object;
  };
  const texts = {
    'packages/tanstack-table/README.md': readme,
    'examples/tanstack-table/README.md': exampleReadme,
    'packages/tanstack-table/package.json': read('../package.json'),
  };

  test.each(Object.entries(texts))(
    '%s carries no status word, accuracy claim or local path',
    (_, text) => {
      expect(text).not.toMatch(STATUS_WORD);
      expect(text).not.toMatch(/accura|\d\s?%/i);
      // A path on someone's own machine: a home directory on macOS, Linux or Windows.
      expect(text).not.toMatch(/\/Users\/\w|\/home\/\w|[A-Z]:\\Users\\/);
    },
  );

  test('no README writes sign_in: not signed in is one code', () => {
    expect(readme).not.toContain('sign_in');
    expect(exampleReadme).not.toContain('sign_in');
    expect('sign_in' in helper).toBe(false);
    expect(readme).toContain('401 `unauthenticated_user`');
    expect(helper.UNAUTHENTICATED_USER_CODE).toBe('unauthenticated_user');
  });

  test('the npm README links only to the status page, the two pages and the example', () => {
    const targets = [...readme.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1] ?? '');
    for (const target of targets) expect(LINKS, `link to ${target}`).toContain(target);
    expect(readme).not.toContain('![');
    const addresses = [
      ...readme.matchAll(/(?:https?:\/\/)?(?:[\w-]+\.)*(?:gridsay\.com|github\.com)[^\s)\]`'"]*/g),
    ];
    for (const [address] of addresses) {
      const full = address.startsWith('http') ? address : `https://${address}`;
      expect([...LINKS, ENDPOINT], address).toContain(full);
    }
    for (const link of LINKS.slice(0, 3)) expect(readme).toContain(link);
    expect(readme).toContain(LINKS[3]);
  });

  test('the example README links only to the status page and the docs', () => {
    const targets = [...exampleReadme.matchAll(/\]\(([^)\s]+)\)|<(https?:[^>]+)>/g)].map(
      (match) => match[1] ?? match[2] ?? '',
    );
    for (const target of targets) {
      expect([...LINKS, 'http://localhost:3400'], `link to ${target}`).toContain(target);
    }
    expect(exampleReadme).not.toContain('![');
    for (const [address] of exampleReadme.matchAll(/https?:\/\/[^\s)\]`'">]+/g)) {
      expect(
        [...LINKS, ENDPOINT, 'http://localhost:3400', 'https://api.gridsay.com'],
        address,
      ).toContain(address);
    }
  });

  test('TanStack Table is named in plain text, with the non-affiliation line and the version rule', () => {
    expect(squash(readme)).toContain(
      'Gridsay is an independent product, not affiliated with or endorsed by the TanStack Table project.',
    );
    expect(squash(exampleReadme)).toContain(
      'Gridsay is an independent product, not affiliated with or endorsed by the TanStack Table project.',
    );
    expect(pkg.description).toBe(
      'Gridsay assistant for TanStack Table v9: ask a table in plain words. Not affiliated with TanStack.',
    );
    expect(readme).toContain('Before 1.0 a breaking change raises the minor version.');
  });

  test('the versions section states what package.json says', () => {
    expect(pkg.peerDependencies).toMatchObject({ '@tanstack/table-core': '^9.3.1', react: '>=18' });
    const text = squash(readme);
    expect(text).toContain('**TanStack Table v9 only.**');
    expect(text).toContain('`@tanstack/table-core` `^9.3.1`');
    expect(text).toContain('9.3.1 is the version the tests run on');
    expect(text).toContain('needs React 18 or later');
    expect(text).toContain('works with any v9 adapter, tested with React only');
    expect(text).toContain('v8 is not supported');
  });
});

describe('the example README', () => {
  const dir = new URL('../../../examples/tanstack-table/', import.meta.url);
  const exists = (path: string) => existsSync(new URL(path, dir));

  test('a clean clone with only a key can follow it', () => {
    const scripts = JSON.parse(read('../../../examples/tanstack-table/package.json')).scripts;
    expect(scripts.dev).toContain('--port 3400');
    expect(scripts.predev).toContain('turbo run build');
    expect(exampleReadme).toContain('http://localhost:3400');
    expect(exampleReadme).toContain('`pnpm install`');
    expect(exampleReadme).toContain('`pnpm dev`');
    const env = read('../../../examples/tanstack-table/.env.example');
    expect(env).toMatch(/^GRIDSAY_URL=https:\/\/api\.gridsay\.com$/m);
    expect(env).toMatch(/^GRIDSAY_SECRET_KEY=/m);
    expect(exampleReadme).toContain('`.env.example`');
    expect(exampleReadme).toContain('GRIDSAY_SECRET_KEY');
    expect(read('../package.json')).toBeTruthy();
    expect(JSON.parse(read('../../../package.json')).engines.node).toBe('>=22.18.0');
    expect(exampleReadme).toContain('Node.js 22.18 or later');
  });

  test('every file it names exists, and the route does what it says', () => {
    const named = [...exampleReadme.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1] ?? '');
    expect(named.length).toBeGreaterThanOrEqual(5);
    for (const path of named) expect(exists(path), path).toBe(true);
    const route = read('../../../examples/tanstack-table/app/api/tanstack-table/route.ts');
    expect(route).toContain("redirect: 'error'");
    expect(route).toContain('/api/v1/datagrid/prompt');
    expect(route).toContain('not configured');
    expect(read('../../../examples/tanstack-table/app/api/tanstack-table/route.test.ts')).toContain(
      'never sends the secret key on to where a redirect points',
    );
  });
});

afterAll(() => vi.unstubAllGlobals());

describe('the component in the quick start', () => {
  const component = typed.find((block) => block.code.includes('useTableAssistant('))?.code ?? '';

  test('is a client component that shows the error as a sentence', () => {
    expect(component.startsWith("'use client';\n")).toBe(true);
    expect(component).toContain('{error.message}');
    // An object rendered as a React child throws, and String(error) shows "GridsayError: …".
    expect(component).not.toContain('String(error)');
    expect(component).not.toMatch(/\{error\}/);
  });

  test('the README says where it goes, by its own name and props', () => {
    expect(component).toContain('export function Orders({ data }');
    expect(readme).toContain('Save it as `app/orders.tsx` and render `<Orders data={orders} />`');
  });

  test("the detail of a table that throws on the answer is the README's, word for word", async () => {
    network(() => ok({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const target = makeTable(DATA, COLUMNS, {
      onSortingChange: () => {
        throw new Error('mine');
      },
    });
    const error = await rejection(createTableAssistant(target, { url: '/route' }).ask('q'));
    expect(error).toMatchObject({ code: CANNOT_APPLY_CODE });
    const { detail } = error as GridsayError;
    expect(detail).toBeTruthy();
    expect(readme).toContain(`the detail \`${detail}\``);
  });
});
