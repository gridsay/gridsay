/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as helper from './index';
import { type AgGridApi, createAgGridAssistant, GridsayError, NO_SCHEMA, SIGN_IN } from './index';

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
        } else {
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
    expect(await response.json()).toEqual({ ok: false, message: SIGN_IN });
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
    expect(error).toMatchObject({ message: NO_SCHEMA });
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
    expect(text).toContain('prints a notice in the console and shows no watermark on localhost');
    expect(text).toContain('AG Grid 36.x');
    expect(text).toContain('checked against AG Grid 36.0.0 and the newest 36.x');
    expect(text).not.toContain('tested on');
    for (const name of [
      'packages/ag-grid/README.md',
      'examples/ag-grid/README.md',
      'examples/ag-grid/.env.example',
    ] as const) {
      expect(texts[name], name).not.toMatch(/(?<!no )watermark/i);
    }
    expect(read('../../../examples/ag-grid/src/app.tsx')).not.toMatch(/watermark/i);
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

  test('the root README no longer names what is not in 0.1.0', () => {
    const planned = texts['README.md'].split('## Planned for 0.1.x')[1]?.split('\n## ')[0] ?? '';
    expect(planned).not.toContain('reset(');
    expect(planned).not.toMatch(/hook/i);
  });
});
