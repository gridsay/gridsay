/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import * as core from '@gridsay/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as mui from '../../mui-x-data-grid/src/index';
import * as helper from './index';
import {
  type AgGridApi,
  createAgGridAssistant,
  GridsayError,
  NO_SCHEMA,
  NO_SCHEMA_CODE,
  UNAUTHENTICATED_USER,
} from './index';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const readme = read('../README.md');
const squash = (text: string) => text.replace(/\s+/g, ' ');

/** The attribution wording the README must carry, word for word. */
const ATTRIBUTION =
  'AG Grid is a trademark of AG Grid Ltd. Gridsay is an independent product, not affiliated with, sponsored or endorsed by AG Grid Ltd.';
const ADAPTER =
  'It contains no AG Grid code: you install AG Grid yourself, under your own AG Grid licence.';

/** The only places the npm README may send a reader, and the one API address its code may name. */
const LINKS = [
  'https://gridsay.com/features#status',
  'https://gridsay.com/product/ag-grid',
  'https://github.com/gridsay/gridsay/tree/main/examples/ag-grid',
];
const ENDPOINT = 'https://api.gridsay.com/api/v1/aggrid/prompt';

const blocks = [...readme.matchAll(/```(\w*)\n([\s\S]*?)```/g)].map((match) => ({
  lang: match[1] ?? '',
  code: match[2] ?? '',
}));
const codeBlocks = blocks.filter((block) => ['ts', 'tsx', 'js', 'jsx'].includes(block.lang));

/** False after `pnpm install --filter=!@gridsay/example-ag-grid`, which leaves out AG Grid Enterprise. */
const exampleInstalled = existsSync(
  new URL('../../../examples/ag-grid/node_modules/', import.meta.url),
);

/**
 * Whether a name appears in the type declarations of a package the example installs. Never loads
 * the package: AG Grid Enterprise is commercial code that no automated job here may run.
 */
function declared(pkg: string, name: string) {
  const installed = (dir: string) =>
    new URL(`../../../examples/ag-grid/node_modules/${dir}/`, import.meta.url);
  const root = installed(pkg);
  const { types, typings } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as {
    types?: string;
    typings?: string;
  };
  const entry = types ?? typings;
  // A package without its own types has them in @types/<name>.
  const declarations = entry
    ? new URL(entry, root)
    : new URL('index.d.ts', installed(`@types/${pkg.replace('@', '').replace('/', '__')}`));
  return new RegExp(`\\b${name}\\b`).test(readFileSync(declarations, 'utf8'));
}

/** Names exported as types from the helper's source, which a running module cannot show. */
const typeExports = new Set(
  [read('./index.ts'), read('./types.ts')].flatMap((source) => [
    ...[...source.matchAll(/export\s+type\s+(\w+)/g)].map((match) => match[1] ?? ''),
    ...[...source.matchAll(/export\s+type\s*\{([^}]*)\}/g)].flatMap((match) =>
      (match[1] ?? '').split(',').map((name) => name.trim()),
    ),
  ]),
);

describe('code blocks', () => {
  test('the README has the blocks the quick start promises', () => {
    expect(codeBlocks.length).toBeGreaterThanOrEqual(6);
    expect(codeBlocks.some((block) => block.code.includes('AiToolkitModule'))).toBe(true);
    expect(codeBlocks.some((block) => block.code.includes('createGrid('))).toBe(true);
    expect(codeBlocks.some((block) => block.code.includes('<AgGridReact'))).toBe(true);
  });

  test.each(codeBlocks.map((block, i) => [i, block.code] as const))(
    'block %i imports only what exists',
    (_, code) => {
      for (const match of code.matchAll(/import\s+(type\s+)?([\s\S]*?)\s+from\s+'([^']+)'/g)) {
        const [, whole, clause = '', source = ''] = match;
        const names = [...(clause.match(/\{([^}]*)\}/)?.[1] ?? '').split(',')]
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name) => ({
            type: Boolean(whole) || name.startsWith('type '),
            name: name.replace(/^type\s+/, ''),
          }));
        if (source === '@gridsay/ag-grid') {
          for (const { type, name } of names) {
            const exists = type ? typeExports.has(name) : name in helper;
            expect(exists, `${name} is not exported by @gridsay/ag-grid`).toBe(true);
          }
        } else if (exampleInstalled) {
          for (const { name } of names) {
            expect(declared(source, name), `${name} is not declared by ${source}`).toBe(true);
          }
        }
      }
    },
  );

  test('a js block is JavaScript: no TypeScript syntax', () => {
    const jsBlocks = blocks.filter((block) => block.lang === 'js');
    expect(jsBlocks.length).toBeGreaterThan(0);
    const dir = mkdtempSync(`${tmpdir()}/readme-js-`);
    jsBlocks.forEach(({ code }, i) => {
      const file = `${dir}/block-${i}.mjs`;
      writeFileSync(file, code);
      const { status, stderr } = spawnSync(process.execPath, ['--check', file], {
        encoding: 'utf8',
      });
      expect(status, stderr).toBe(0);
    });
  });

  test('every option the code passes to createAgGridAssistant is real', () => {
    const real = new Set(Object.keys(optionChecks));
    for (const { code } of codeBlocks) {
      for (const call of code.matchAll(/createAgGridAssistant\(\s*[\w.]+,\s*\{([^}]*)\}/g)) {
        for (const key of (call[1] ?? '').matchAll(/(\w+)\s*:/g)) expect(real).toContain(key[1]);
      }
    }
  });
});

describe('server route', () => {
  const route = codeBlocks.find((block) => block.code.includes('export async function POST'));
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
    new Request('http://localhost/api/ag-grid', { method: 'POST', body: '{"query":"q"}' });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test('is in the README', () => {
    expect(route).toBeDefined();
  });

  test('refuses everyone as written, and never calls Gridsay', async () => {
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
    const trial = codeBlocks.find((block) => block.code.includes('NODE_ENV'))?.code.trim() ?? '';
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

/** Each option of the README's table, and what it does to the request. */
const optionChecks: Record<string, () => Promise<void>> = {
  url: async () => {
    const { calls } = await ask({ url: '/route' });
    expect(calls[0]?.[0]).toBe('/route');
  },
  schema: async () => {
    const { api } = await ask({ schema: { exclude: ['pivot'] } });
    expect(api.getStructuredSchema).toHaveBeenCalledWith({ exclude: ['pivot'] });
  },
  headers: async () => {
    const { calls } = await ask({ headers: { 'x-mine': '1' } });
    expect(headersOf(calls)).toMatchObject({ 'x-mine': '1' });
  },
  publishableKey: async () => {
    const { calls } = await ask({ publishableKey: 'pk' });
    expect(headersOf(calls)).toMatchObject({ 'x-api-key': 'pk' });
  },
  getToken: async () => {
    const { calls } = await ask({ getToken: () => 'token' });
    expect(headersOf(calls)).toMatchObject({ authorization: 'Bearer token' });
  },
  additionalContext: async () => {
    const { calls } = await ask({ additionalContext: 'notes' });
    expect(bodyOf(calls).options).toEqual({ additionalContext: 'notes' });
  },
  privateMode: async () => {
    const { calls } = await ask({ privateMode: true });
    expect(bodyOf(calls).options).toEqual({ privateMode: true });
  },
  referenceId: async () => {
    const { calls } = await ask({ referenceId: 'u1' });
    expect(bodyOf(calls).options).toEqual({ metadata: { referenceId: 'u1' } });
  },
};

type Calls = [string, RequestInit][];
const headersOf = (calls: Calls) => (calls[0]?.[1].headers ?? {}) as Record<string, string>;
const bodyOf = (calls: Calls) => JSON.parse(String(calls[0]?.[1].body)) as Record<string, unknown>;

function fakeApi(schema: unknown = { type: 'object', properties: {} }) {
  return {
    getStructuredSchema: vi.fn(() => schema),
    getColumn: () => null,
    getState: () => ({}),
    setState: vi.fn(),
  } satisfies AgGridApi;
}

const answer = (overrides: Record<string, unknown> = {}) =>
  Response.json(
    {
      ok: true,
      data: {
        gridState: { sort: { sortModel: [] } },
        propertiesToIgnore: [],
        explanation: 'Done.',
        conversationId: 'c1',
        ...overrides,
      },
    },
    { status: 201 },
  );

async function ask(options: Partial<Parameters<typeof createAgGridAssistant>[1]>) {
  const upstream = vi.fn(async (..._: [string, RequestInit]) => answer());
  vi.stubGlobal('fetch', upstream);
  const api = fakeApi();
  await createAgGridAssistant(api, { url: '/route', ...options }).ask('q');
  return { api, calls: upstream.mock.calls as Calls };
}

describe('what each sample shows the user', () => {
  const ANSWER = { explanation: 'Done.' };
  const ask = async () => ANSWER;
  const undo = async () => true;

  /** Runs sample code as the body of an async function with `scope` in reach; returns `result`. */
  function run(code: string, scope: Record<string, unknown>, result = 'undefined') {
    const body = stripTypeScriptTypes(code.replace(/^import [\s\S]*?;\n/gm, ''));
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
      ...args: string[]
    ) => (...values: unknown[]) => Promise<unknown>;
    return new AsyncFunction(...Object.keys(scope), `${body}\nreturn ${result};`)(
      ...Object.values(scope),
    );
  }

  const block = (needle: string) => codeBlocks.find((b) => b.code.includes(needle))?.code ?? '';
  const react =
    block('<AgGridReact').match(/onClick=\{(async \(\) => \{[\s\S]*?\})\}\s*>/)?.[1] ?? '';
  const errors = block('showToUser');
  const shown = async (handler: string) => {
    const seen: unknown[] = [];
    await run(`await (${handler})();`, {
      assistant: { current: { ask } },
      alert: (value: unknown) => seen.push(value),
    });
    return seen;
  };

  test('the README React button alerts the explanation', async () => {
    expect(await shown(react)).toEqual(['Done.']);
  });

  test('the check catches a sample that shows the answer object instead', async () => {
    const mutated = react.replace('answer.explanation', 'answer');
    expect(mutated).not.toBe(react);
    expect(await shown(mutated)).not.toEqual(['Done.']);
  });

  test('the README error sample shows the explanation, and the check catches the object', async () => {
    for (const [code, expected] of [
      [errors, ['Done.']],
      [errors.replace(').explanation', ')'), [ANSWER]],
    ] as const) {
      const seen: unknown[] = [];
      await run(code, { ask, GridsayError, console, showToUser: (v: unknown) => seen.push(v) });
      expect(seen).toEqual(expected);
    }
  });

  test('the README step 5 sample and the CLI snippet give the explanation to show', async () => {
    const cli = read('../../cli/src/project/tables.ts')
      .match(/code: `(import \{ createAgGridAssistant \}[\s\S]*?)`,/)?.[1]
      ?.replace(/\\`/g, '`');
    expect(cli).toBeDefined();
    expect(await run(block('await undo()'), { ask, undo }, 'explanation')).toBe('Done.');
    const scope = { api: {}, createAgGridAssistant: () => ({ ask, undo }) };
    expect(await run(cli ?? '', scope, 'explanation')).toBe('Done.');
  });

  test("the example app's history shows the explanation", async () => {
    const app = read('../../../examples/ag-grid/src/app.tsx');
    const asked = app.match(/^\s*const .+ = await assistant\.current\.ask\(query\);$/m)?.[0] ?? '';
    const entry = app.match(/^\s*entry = \{ question: query, text: .+, lines \};$/m)?.[0] ?? '';
    expect(asked && entry).toBeTruthy();
    const code = `${asked}\nconst lines = [];\nlet entry;\n${entry}`;
    expect(await run(code, { assistant: { current: { ask } }, query: 'q' }, 'entry.text')).toBe(
      'Done.',
    );
  });
});

describe('what the README says about the helper', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('its option table names exactly the options that exist, and each one works', async () => {
    const section = readme.split('\n## Options\n')[1]?.split('\n## ')[0] ?? '';
    const documented = [...section.matchAll(/^\| ((?:`\w+`(?:, )?)+) \|/gm)].flatMap((row) =>
      [...(row[1] ?? '').matchAll(/`(\w+)`/g)].map((name) => name[1] ?? ''),
    );
    expect(new Set(documented)).toEqual(new Set(Object.keys(optionChecks)));
    for (const check of Object.values(optionChecks)) await check();
  });

  test('every section `schema.exclude` may name is a real one', () => {
    const row = readme.split('\n').find((line) => line.startsWith('| `schema` |')) ?? '';
    const names = [
      ...(row
        .split('`exclude`')[1]
        ?.split('`columns`')[0]
        ?.matchAll(/'(\w+)'/g) ?? []),
    ];
    expect(names).toHaveLength(7);
    const types = read('./types.ts');
    for (const [, name] of names) expect(types).toContain(`'${name}'`);
  });

  test('a refusal and a failure reach the caller with status, code, retryAfter and detail', async () => {
    const failure = {
      ok: false,
      code: 'rate_limited',
      message: 'Busy.',
      retryAfter: 7,
      detail: 'Why.',
    };
    vi.stubGlobal('fetch', async () => Response.json(failure, { status: 429 }));
    const error = await createAgGridAssistant(fakeApi(), { url: '/route' })
      .ask('q')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({
      message: 'Busy.',
      status: 429,
      code: 'rate_limited',
      retryAfter: 7,
      detail: 'Why.',
    });
    for (const code of [
      'invalid_request',
      'context_too_large',
      'rate_limited',
      'upstream_unavailable',
    ]) {
      expect(readme).toContain(`\`${code}\``);
    }
    expect(readme).toContain('`query_not_understood`');
  });

  test('NO_SCHEMA is what a grid without the modules gets, and nothing is sent', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const error = await createAgGridAssistant(fakeApi(null), { url: '/route' })
      .ask('q')
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ message: NO_SCHEMA, code: NO_SCHEMA_CODE });
    expect(upstream).not.toHaveBeenCalled();
    expect(squash(readme)).toContain(squash(NO_SCHEMA));
    expect(readme).toContain('Register AiToolkitModule and GridStateModule');
  });

  test('a new assistant starts a new conversation, and the same one continues it', async () => {
    const upstream = vi.fn(async (..._: [string, RequestInit]) => answer());
    vi.stubGlobal('fetch', upstream);
    const first = createAgGridAssistant(fakeApi(), { url: '/route' });
    await first.ask('one');
    await first.ask('two');
    await createAgGridAssistant(fakeApi(), { url: '/route' }).ask('three');
    const ids = (upstream.mock.calls as Calls).map(
      ([, init]) => JSON.parse(String(init.body)).conversationId,
    );
    expect(ids).toEqual([undefined, 'c1', undefined]);
    expect(readme).toContain('To start a new conversation, create a new assistant.');
  });
});

describe('what the README must say, and must not', () => {
  const STATUS_WORD = /\b(alpha|beta|early[- ]access)\b/i;
  const texts = {
    'packages/ag-grid/README.md': readme,
    'README.md': read('../../../README.md'),
    'examples/ag-grid/README.md': read('../../../examples/ag-grid/README.md'),
    'examples/ag-grid/.env.example': read('../../../examples/ag-grid/.env.example'),
    'examples/ag-grid/src/app.tsx': read('../../../examples/ag-grid/src/app.tsx'),
    'packages/ag-grid/package.json': read('../package.json'),
    'packages/core/README.md': read('../../core/README.md'),
    'packages/mui-x-data-grid/README.md': read('../../mui-x-data-grid/README.md'),
  };

  test.each(Object.entries(texts))('%s carries no status word', (_, text) => {
    expect(text).not.toMatch(STATUS_WORD);
  });

  test('the attribution line and the adapter sentence are word for word', () => {
    expect(squash(readme)).toContain(ATTRIBUTION);
    expect(squash(texts['README.md'])).toContain(ATTRIBUTION);
    expect(squash(texts['examples/ag-grid/README.md'])).toContain(ATTRIBUTION);
    expect(squash(readme)).toContain(ADAPTER);
    expect(JSON.parse(texts['packages/ag-grid/package.json']).description).toBe(
      "Gridsay adapter for AG Grid's AI Toolkit. Not affiliated with AG Grid Ltd.",
    );
  });

  test('the licence paragraph says what AG Grid asks, and the watermark claim is not back', () => {
    const text = squash(readme);
    expect(text).toContain("AG Grid's AI features need it");
    expect(text).toContain('own AG Grid Enterprise licence');
    expect(text).toContain(
      'Without a licence key, AG Grid prints a notice in the console and may show a watermark.',
    );
    expect(text).toContain('AG Grid 36.x');
    expect(text).toContain('checked against AG Grid 36.0.0 and the newest 36.x');
    expect(text).not.toContain('tested on');
    expect(text).not.toMatch(/works without one|needs none/);
    expect(squash(texts['README.md'])).not.toMatch(/needs none/);
    for (const name of [
      'packages/ag-grid/README.md',
      'examples/ag-grid/README.md',
      'examples/ag-grid/.env.example',
    ] as const) {
      expect(texts[name], name).not.toMatch(/no watermark|watermark on localhost/i);
    }
    expect(read('../../../examples/ag-grid/src/app.tsx')).not.toMatch(/watermark/i);
  });

  test('the versioning rule: codes are the contract, majors only for breaks', () => {
    const text = squash(readme);
    expect(text).toContain(
      '`@gridsay/ag-grid` follows semver from 1.0.0. It pins `@gridsay/core` exactly.',
    );
    expect(text).toContain(
      '**Codes are the contract; sentences are not.** Match on `error.code`. The sentences (`error.message`, and the exported `NO_SCHEMA`, `INVALID_ANSWER` and the others) are for people and may be reworded in a minor.',
    );
    expect(text).toContain(
      '**A major** for anything that breaks what this package exports, whether the change is here or in `@gridsay/core`: a removed or changed export, type, option or error code, or a new required method on `AgGridApi`.',
    );
    expect(text).toContain(
      '**A minor** for what only adds: a new optional field on `GridsayError` or on an answer, a new option, a new error code.',
    );
    expect(text).not.toMatch(/rely on further methods|messages may change/);
  });

  test('the packed package.json pins @gridsay/core to its exact version', () => {
    const dir = mkdtempSync(`${tmpdir()}/ag-grid-pack-`);
    const pack = spawnSync('pnpm', ['pack', '--pack-destination', dir], {
      cwd: new URL('..', import.meta.url),
      encoding: 'utf8',
    });
    expect(pack.status, pack.stderr).toBe(0);
    const tarball = readdirSync(dir).find((name) => name.endsWith('.tgz')) ?? '';
    const untar = spawnSync('tar', [
      '-xzf',
      `${dir}/${tarball}`,
      '-C',
      dir,
      'package/package.json',
    ]);
    expect(untar.status).toBe(0);
    const packed = JSON.parse(readFileSync(`${dir}/package/package.json`, 'utf8'));
    const { version } = JSON.parse(read('../../core/package.json')) as { version: string };
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(packed.dependencies).toEqual({ '@gridsay/core': version });
  }, 30_000);

  test('the README says what leaves the browser, and promises no rollback', () => {
    const text = squash(readme);
    expect(text).toContain(
      "With every question, and with no opt-in, the helper sends the question, the grid's schema and the grid's whole state from `getState()`. The state can hold the values in your filters and the ids of selected and expanded rows",
    );
    expect(text).toContain(
      '`schema.exclude` and `includeSetValues: false` limit the schema, not the state.',
    );
    expect(text).toContain('**Applying an answer and undoing are best effort.**');
    expect(text).not.toMatch(/put back as it was|changed nothing|does not read your row data/);
  });

  test('the npm README links only to the status page, the product page and the example', () => {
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
    for (const link of LINKS) expect(readme).toContain(link);
  });

  test('the root README sends every table row to the status page', () => {
    const rows = texts['README.md']
      .split('\n')
      .filter((line) => /^\| \[`@gridsay\/(mui-x|tanstack|ag)/.test(line));
    expect(rows).toHaveLength(3);
    for (const row of rows)
      expect(row).toContain('| [Status](https://gridsay.com/features#status) |');
    expect(texts['README.md']).not.toContain('Served');
  });

  test('the root README plans reset() for AG Grid only, and says nothing of the hook', () => {
    const planned = texts['README.md'].split('## Planned for 0.1.x')[1]?.split('\n## ')[0] ?? '';
    const reset = planned
      .replace(/\n {2}/g, ' ')
      .split('\n')
      .filter((line) => line.includes('reset('));
    expect(reset).toHaveLength(1);
    expect(reset[0]).toContain('@gridsay/ag-grid');
    expect(reset[0]).not.toContain('tanstack');
    expect(planned).not.toMatch(/hook/i);
  });

  test('the core and MUI X READMEs link only to pages and files that exist', () => {
    const exist = [
      'https://gridsay.com/docs/quickstart',
      'https://gridsay.com/docs/browser-keys',
      'https://gridsay.com/features#status',
      'https://github.com/gridsay/gridsay/tree/main/examples/mui-x-data-grid',
      'https://api.gridsay.com/api/v1/datagrid/prompt',
    ];
    for (const name of ['packages/core/README.md', 'packages/mui-x-data-grid/README.md'] as const) {
      const addresses = texts[name].match(/https?:\/\/[^\s)\]`'"]+/g) ?? [];
      for (const address of addresses) expect(exist, `${name}: ${address}`).toContain(address);
    }
  });
});

/** The codes a README may name that are the gateway's, not a constant of any package. */
const GATEWAY_CODES = [
  'invalid_request',
  'context_too_large',
  'rate_limited',
  'quota_exceeded',
  'upstream_unavailable',
  'query_not_understood',
];

/** The rows of a Markdown table whose first cell is the backticked `code`. */
const rowOf = (text: string, code: string) =>
  text.split('\n').filter((line) => line.startsWith(`| \`${code}\` |`));

/** The codes in the first column of the error tables: those headed `code`, or Error. */
function codeColumn(text: string) {
  const tables = text
    .split(/\n(?!\|)/)
    .map((block) => block.split('\n').filter((l) => l.startsWith('|')));
  return tables
    .filter((rows) => /^\| (`code`|Error) \|/.test(rows[0] ?? ''))
    .flatMap((rows) => rows.slice(2))
    .flatMap((row) => [...(row.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ''));
}

const ANY_CODE = '([a-z]+(?:_[a-z]+)*)';

const packages = {
  '@gridsay/core': { text: read('../../core/README.md'), exports: core as Record<string, unknown> },
  '@gridsay/ag-grid': { text: readme, exports: helper as Record<string, unknown> },
  '@gridsay/mui-x-data-grid': {
    text: read('../../mui-x-data-grid/README.md'),
    exports: mui as Record<string, unknown>,
  },
};

describe.each(Object.entries(packages))('%s README and its codes', (_, { text, exports }) => {
  const codes = Object.entries(exports).filter(
    (entry): entry is [string, string] =>
      entry[0].endsWith('_CODE') && typeof entry[1] === 'string',
  );

  test('every code the package exports is named, beside its sentence when it has one', () => {
    expect(codes.length).toBeGreaterThanOrEqual(5);
    for (const [key, code] of codes) {
      expect(text, key).toContain(`\`${code}\``);
      const sentenceKey = key.replace(/_CODE$/, '');
      const sentence = exports[sentenceKey];
      if (typeof sentence === 'string') {
        expect(text, sentenceKey).toContain(`\`${sentenceKey}\``);
        expect(squash(text), sentenceKey).toContain(squash(sentence));
      }
    }
  });

  test('every code it names is an exported constant or one of the gateway codes', () => {
    const named = [
      // Anywhere, a quoted snake_case word.
      ...[...text.matchAll(/[`'"]([a-z]+(?:_[a-z]+)+)[`'"]/g)].map((match) => match[1] ?? ''),
      // Where only a code can stand, single words too: the tables' code column, "`code` `x`",
      // a sentence followed by its code in brackets, and a comparison with `code`.
      ...codeColumn(text),
      ...[...text.matchAll(new RegExp(`\`code\` \`${ANY_CODE}\``, 'g'))].map((m) => m[1] ?? ''),
      ...[...text.matchAll(new RegExp(`"[^"\n]+" \\(\`${ANY_CODE}\`\\)`, 'g'))].map(
        (m) => m[1] ?? '',
      ),
      ...[...text.matchAll(new RegExp(`code === '${ANY_CODE}'`, 'g'))].map((m) => m[1] ?? ''),
    ];
    expect(codeColumn(text).length).toBeGreaterThanOrEqual(5);
    const known = new Set([...codes.map(([, code]) => code), ...GATEWAY_CODES]);
    for (const code of named) expect(known, code).toContain(code);
  });

  test('the unauthenticated_user row gives both causes, and the sentence a 401 may bring', () => {
    const [row = ''] = rowOf(text, 'unauthenticated_user');
    expect(rowOf(text, 'unauthenticated_user')).toHaveLength(1);
    expect(row).toContain(
      '`getToken` threw or returned nothing (nothing was sent), or the response was a 401 whose body names no other code.',
    );
    expect(row).toContain(
      '`UNAUTHENTICATED_USER`: "Sign in to use the assistant." (or your route\'s own sentence)',
    );
  });

  test('a route in it refuses a signed-out caller with a 401 and unauthenticated_user', () => {
    const blocks = [...text.matchAll(/```\w*\n([\s\S]*?)```/g)].map((match) => match[1] ?? '');
    const routes = blocks.filter((code) => code.includes('export async function POST'));
    const refusals = routes.flatMap((code) => [
      ...code.matchAll(/Response\.json\(([^;]*?)\{ status: 401 \},?\s*\)/g),
    ]);
    // Every route refuses someone, so a route without a matching 401 means this check went blind.
    expect(refusals.length).toBeGreaterThanOrEqual(routes.length);
    for (const [refusal] of refusals) expect(refusal).toContain("code: 'unauthenticated_user'");
  });

  test('the not_json row sends a 401 to unauthenticated_user', () => {
    expect(rowOf(text, 'not_json')).toHaveLength(1);
    expect(rowOf(text, 'not_json')[0]).toContain('(a 401 is `unauthenticated_user` instead)');
  });

  test('says to compare codes, never messages', () => {
    expect(text).toMatch(/compare[^\n]{0,60}never[^\n]{0,30}message/i);
  });
});

describe('what the AG Grid README says each local code means', () => {
  afterEach(() => vi.unstubAllGlobals());

  const failure = async (
    arrange: (
      api: ReturnType<typeof fakeApi>,
    ) => Partial<Parameters<typeof createAgGridAssistant>[1]>,
    respond?: () => Promise<Response>,
    prepare?: (api: ReturnType<typeof fakeApi>) => void,
  ) => {
    const upstream = vi.fn(respond ?? (async () => answer()));
    vi.stubGlobal('fetch', upstream);
    const api = fakeApi();
    prepare?.(api);
    const error = await createAgGridAssistant(api, { url: '/route', ...arrange(api) })
      .ask('q')
      .catch((caught: unknown) => caught);
    return { error: error as GridsayError, upstream };
  };

  test('unauthenticated_user, unexpected_error, connection_failed, not_json, invalid_answer', async () => {
    const thrown = new Error('mine');
    const signIn = await failure(() => ({ getToken: () => '' }));
    expect(signIn.error).toMatchObject({
      code: 'unauthenticated_user',
      message: core.UNAUTHENTICATED_USER,
    });
    expect(core.UNAUTHENTICATED_USER_CODE).toBe('unauthenticated_user');
    expect(signIn.upstream).not.toHaveBeenCalled();

    // A 401 that names no code is the same failure, whatever the body; one that names a code keeps it.
    for (const bare of [
      () => Response.json({ ok: false }, { status: 401 }),
      () => new Response('Unauthorized', { status: 401 }),
    ]) {
      const refused = await failure(
        () => ({}),
        async () => bare(),
      );
      expect(refused.error).toMatchObject({
        code: 'unauthenticated_user',
        status: 401,
        message: core.UNAUTHENTICATED_USER,
      });
    }
    const said = await failure(
      () => ({}),
      async () => Response.json({ ok: false, message: 'Log in first.' }, { status: 401 }),
    );
    expect(said.error).toMatchObject({ code: 'unauthenticated_user', message: 'Log in first.' });
    const named = await failure(
      () => ({}),
      async () =>
        Response.json({ ok: false, message: 'No.', code: 'invalid_api_key' }, { status: 401 }),
    );
    expect(named.error).toMatchObject({ code: 'invalid_api_key', status: 401 });
    expect(squash(readme)).toContain(
      'A 401 from your own route has status 401 and code `unauthenticated_user`, unless its body names another code.',
    );
    expect(squash(readme)).toContain(
      'A caller your route turns away gets `status` 401, `code` `unauthenticated_user` and the sentence your route sent',
    );

    const headers = await failure(() => ({
      headers: () => {
        throw thrown;
      },
    }));
    expect(headers.error).toMatchObject({ code: 'unexpected_error', message: core.INVALID_ANSWER });
    expect(headers.error.cause).toBe(thrown);

    const down = await failure(
      () => ({}),
      async () => Promise.reject(new TypeError('offline')),
    );
    expect(down.error).toMatchObject({
      code: 'connection_failed',
      message: core.CONNECTION_FAILED,
    });

    const route = await failure(
      () => ({}),
      async () => new Response('Not found', { status: 404 }),
    );
    expect(route.error).toMatchObject({ code: 'not_json', status: 404, message: core.NOT_JSON });

    const odd = await failure(
      () => ({}),
      async () => Response.json({ data: {} }, { status: 201 }),
    );
    expect(odd.error).toMatchObject({ code: 'invalid_answer', message: core.INVALID_ANSWER });
    const bare = await failure(
      () => ({}),
      async () => Response.json({ ok: false }, { status: 500 }),
    );
    expect(bare.error).toMatchObject({ code: 'invalid_answer', status: 500 });
  });

  test('cannot_apply keeps the grid as it was, and no_state sends nothing', async () => {
    const calls: unknown[] = [];
    const refused = await failure(
      () => ({}),
      undefined,
      (api) => {
        api.setState.mockImplementation((state: unknown) => {
          calls.push(state);
          throw new Error('grid says no');
        });
      },
    );
    expect(refused.error).toMatchObject({ code: 'cannot_apply', message: core.INVALID_ANSWER });
    expect(refused.error.cause).toBeInstanceOf(Error);
    expect(calls).toHaveLength(2); // the answer, then the grid as it was

    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const noState = { ...fakeApi(), getState: () => null };
    const error = await createAgGridAssistant(noState, { url: '/route' })
      .ask('q')
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'no_state', message: helper.NO_STATE });
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('the questions the README asks', () => {
  /**
   * What each question in the README's code needs from the React example's columns: the filters
   * a column may have, and the columns to sort or group by. A new question needs an entry here.
   */
  const NEEDS: Record<
    string,
    { filter?: Record<string, string[]>; sort?: string[]; group?: string[] }
  > = {
    'orders over 500 from Germany': {
      filter: {
        amount: ['agNumberColumnFilter'],
        country: ['agTextColumnFilter', 'agSetColumnFilter'],
      },
    },
    'orders over 500 from Germany, newest first': {
      filter: {
        amount: ['agNumberColumnFilter'],
        country: ['agTextColumnFilter', 'agSetColumnFilter'],
      },
      sort: ['date'],
    },
    // The errors section's example of a question the assistant declines: it needs none of these.
    'make a chart of orders by country': {},
  };
  const MODULE_OF: Record<string, string> = {
    agNumberColumnFilter: 'NumberFilterModule',
    agTextColumnFilter: 'TextFilterModule',
    agSetColumnFilter: 'SetFilterModule',
    agDateColumnFilter: 'DateFilterModule',
  };

  type Column = { field?: string; filter?: unknown; sortable?: boolean; enableRowGroup?: boolean };
  const react = codeBlocks.find((block) => block.code.includes('<AgGridReact'))?.code ?? '';
  const literal = /const columnDefs[^=]*=\s*(\[[\s\S]*?\]);/.exec(react)?.[1] ?? '[]';
  const columns: Column[] = new Function(`return ${literal};`)();
  const registered =
    /registerModules\(\[([^\]]*)\]\)/
      .exec(codeBlocks.map((block) => block.code).join('\n'))?.[1]
      ?.split(',')
      .map((name) => name.trim()) ?? [];
  const questions = codeBlocks.flatMap((block) =>
    [...block.code.matchAll(/\bask\('([^']+)'\)/g)].map((match) => match[1] ?? ''),
  );

  test('the React example has its columns and registers modules', () => {
    expect(columns.map((column) => column.field)).toEqual(['country', 'amount', 'date']);
    expect(registered).toEqual(expect.arrayContaining(['GridStateModule', 'AiToolkitModule']));
    expect(questions.length).toBeGreaterThanOrEqual(3);
  });

  test.each(questions)('"%s" can be done by the example grid', (question) => {
    expect(Object.keys(NEEDS), 'a question without an entry in NEEDS').toContain(question);
    const needs = NEEDS[question] ?? {};
    const column = (field: string) => columns.find((candidate) => candidate.field === field);
    for (const [field, filters] of Object.entries(needs.filter ?? {})) {
      const filter = column(field)?.filter;
      expect(filters, `${field} needs one of these filters`).toContain(filter);
      const module = MODULE_OF[String(filter)] ?? '';
      expect(registered, `${String(filter)} needs ${module} registered`).toContain(module);
    }
    for (const field of needs.sort ?? []) {
      expect(column(field), field).toBeDefined();
      expect(column(field)?.sortable, `${field} must stay sortable`).not.toBe(false);
    }
    for (const field of needs.group ?? []) {
      expect(column(field)?.enableRowGroup, `${field} needs enableRowGroup`).toBe(true);
    }
  });
});
