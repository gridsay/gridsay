/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { RequestOptions } from './index';
import * as api from './index';
import {
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  NOT_JSON,
  NOT_JSON_CODE,
  type PromptData,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
} from './index';
import { featuresOf, promptOptionsOf, readResponse, requestHeaders } from './internal';

const data: PromptData = {
  conversationId: 'c1',
  select: -1,
  filters: [],
  aggregation: {},
  sorting: [{ column: 'price', direction: 'desc' }],
  grouping: [],
  pivoting: {},
  chart: null,
};

describe('requestHeaders', () => {
  test('merges header names case-insensitively, as fetch does', async () => {
    const custom = await requestHeaders({ headers: { 'Content-Type': 'text/plain' } });
    expect(custom).toEqual({ 'Content-Type': 'text/plain' });
    expect(new Headers(custom).get('content-type')).toBe('text/plain');
    const own = await requestHeaders({
      headers: { 'X-Api-Key': 'theirs', Authorization: 'Basic x' },
      publishableKey: 'pk_example',
      getToken: () => 'token',
    });
    expect(new Headers(own).get('x-api-key')).toBe('pk_example');
    expect(new Headers(own).get('authorization')).toBe('Bearer token');
    expect(Object.keys(own).sort()).toEqual(['authorization', 'content-type', 'x-api-key']);
  });

  test('sends JSON, your headers, the publishable key and the token', async () => {
    const headers = await requestHeaders({
      headers: async () => ({ 'x-tenant': 't1' }),
      publishableKey: 'pk_example',
      getToken: () => 'token',
    });
    expect(headers).toEqual({
      'content-type': 'application/json',
      'x-tenant': 't1',
      'x-api-key': 'pk_example',
      authorization: 'Bearer token',
    });
  });

  test.each([
    () => '',
    () => {
      throw new Error('signed out');
    },
  ])('rejects with the sign-in message when there is no token', async (getToken) => {
    await expect(requestHeaders({ getToken })).rejects.toThrow(UNAUTHENTICATED_USER);
    await expect(requestHeaders({ getToken })).rejects.toBeInstanceOf(GridsayError);
    await expect(requestHeaders({ getToken })).rejects.toMatchObject({
      code: UNAUTHENTICATED_USER_CODE,
    });
  });
});

test('a headers function that throws rejects with a GridsayError, never its own text', async () => {
  const thrown = new Error('session store unavailable');
  for (const headers of [
    () => {
      throw thrown;
    },
    () => Promise.reject(thrown),
  ]) {
    const error = await requestHeaders({ headers }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({ message: INVALID_ANSWER, code: 'unexpected_error' });
    expect((error as GridsayError).cause).toBe(thrown);
  }
});

test('promptOptionsOf sends only the options that are set', () => {
  expect(promptOptionsOf({})).toEqual({});
  expect(promptOptionsOf({ privateMode: false, referenceId: 'u1' })).toEqual({
    privateMode: false,
    metadata: { referenceId: 'u1' },
  });
  expect(JSON.stringify(promptOptionsOf({}, undefined))).toBe('{}');
  expect(JSON.stringify(promptOptionsOf({ privateMode: true }, { charts: false }))).toBe(
    '{"privateMode":true,"features":{"charts":false}}',
  );
});

describe('featuresOf', () => {
  test('the question’s entries win over the page’s; only true and false are kept', () => {
    expect(
      featuresOf(
        { charts: false, grouping: false, sorting: undefined },
        { grouping: true, filtering: false, charts: undefined },
      ),
    ).toEqual({ charts: false, grouping: true, filtering: false });
    const all = {
      filtering: true,
      sorting: false,
      grouping: true,
      aggregation: false,
      pivoting: true,
      selection: false,
      charts: true,
      columnVisibility: false,
    };
    expect(featuresOf(all)).toEqual(all);
    expect(featuresOf(undefined, all)).toEqual(all);
  });

  test('no entry left is no map, so the field is not sent', () => {
    expect(featuresOf()).toBeUndefined();
    expect(featuresOf({})).toBeUndefined();
    expect(featuresOf({}, {})).toBeUndefined();
    expect(featuresOf({ charts: undefined }, { grouping: undefined })).toBeUndefined();
    // As 0.2.0 read it, from untyped JavaScript.
    expect(featuresOf(JSON.parse('null'), JSON.parse('null'))).toBeUndefined();
  });

  test.each([
    ['{"chart":false}', 'features: unknown name "chart"'],
    ['{"__proto__":true}', 'features: unknown name "__proto__"'],
    ['{"charts":"false"}', 'features.charts: not true or false'],
    ['{"sorting":null}', 'features.sorting: not true or false'],
    ['["charts"]', 'features: not an object'],
    ['true', 'features: not an object'],
  ])('a map Gridsay would refuse, %s, throws on the page or the question', (map, detail) => {
    const asPage = () => featuresOf(JSON.parse(map), { charts: true });
    const asQuestion = () => featuresOf({ charts: true }, JSON.parse(map));
    for (const fold of [asPage, asQuestion]) {
      let error: unknown;
      try {
        fold();
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ message: INVALID_ANSWER, code: 'unexpected_error', detail });
    }
  });
});

describe('a 401', () => {
  test("from your route without a code is the gateway's unauthenticated_user", async () => {
    const said = Response.json({ ok: false, message: 'Log in first.' }, { status: 401 });
    await expect(readResponse(said)).rejects.toMatchObject({
      message: 'Log in first.',
      code: UNAUTHENTICATED_USER_CODE,
      status: 401,
    });
    for (const silent of [
      Response.json({ ok: false }, { status: 401 }),
      new Response('Unauthorized', { status: 401 }),
      Response.json({ error: 'no session' }, { status: 401 }),
    ]) {
      await expect(readResponse(silent)).rejects.toMatchObject({
        message: UNAUTHENTICATED_USER,
        code: UNAUTHENTICATED_USER_CODE,
        status: 401,
      });
    }
  });

  test('with a code keeps it', async () => {
    const response = Response.json(
      { ok: false, message: 'Unknown key.', code: 'invalid_api_key' },
      { status: 401 },
    );
    await expect(readResponse(response)).rejects.toMatchObject({
      message: 'Unknown key.',
      code: 'invalid_api_key',
    });
  });

  test('is the only status given a code the body did not send', async () => {
    const error = await readResponse(
      Response.json({ ok: false, message: 'No.' }, { status: 403 }),
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ message: 'No.', code: undefined, status: 403 });
  });
});

describe('readResponse', () => {
  test('returns the answer of a success envelope', async () => {
    expect(await readResponse(Response.json({ ok: true, data }, { status: 201 }))).toEqual(data);
  });

  test("shows the gateway's message as it is", async () => {
    const response = Response.json({ ok: false, message: 'Sign in to use the assistant.' });
    await expect(readResponse(response)).rejects.toThrow('Sign in to use the assistant.');
  });

  test('rejects a body that is not JSON, or not an answer, each with its code', async () => {
    await expect(readResponse(new Response('<html>'))).rejects.toMatchObject({
      message: NOT_JSON,
      code: NOT_JSON_CODE,
    });
    for (const body of [{ ok: true, data: {} }, [1], { ok: false }]) {
      await expect(readResponse(Response.json(body))).rejects.toMatchObject({
        message: INVALID_ANSWER,
        code: INVALID_ANSWER_CODE,
      });
    }
  });

  test("keeps the gateway's code when it sent no message, and sets none for a message alone", async () => {
    await expect(
      readResponse(Response.json({ ok: false, code: 'rate_limited' }, { status: 429 })),
    ).rejects.toMatchObject({ message: INVALID_ANSWER, code: 'rate_limited' });
    const error = await readResponse(Response.json({ ok: false, message: 'No.' })).catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ message: 'No.', code: undefined });
  });

  test('carries the gateway code, status, wait and detail, with the message unchanged', async () => {
    const response = Response.json(
      {
        ok: false,
        message: 'Too many questions. Try again in 30 seconds.',
        code: 'rate_limited',
        statusCode: 429,
        retryAfter: 30,
        detail: 'The per-user minute limit (10) was reached.',
      },
      { status: 429 },
    );
    const error = await readResponse(response).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({
      message: 'Too many questions. Try again in 30 seconds.',
      code: 'rate_limited',
      status: 429,
      retryAfter: 30,
      detail: 'The per-user minute limit (10) was reached.',
    });
  });

  test('reads the wait from Retry-After when the body has none', async () => {
    const response = Response.json(
      { ok: false, message: 'Busy', code: 'rate_limited' },
      { status: 429, headers: { 'retry-after': '12' } },
    );
    await expect(readResponse(response)).rejects.toMatchObject({ retryAfter: 12 });
  });

  test('keeps the status of a page that is not JSON, such as a wrong route path', async () => {
    const response = new Response('<!doctype html>Not found', { status: 404 });
    await expect(readResponse(response)).rejects.toMatchObject({ message: NOT_JSON, status: 404 });
  });

  test('refuses an answer longer than the gateway would ever send', async () => {
    const filter = { column: 'price', operator: '>', value: 1 };
    const within = { ...data, filters: Array.from({ length: 500 }, () => filter) };
    expect((await readResponse(Response.json({ ok: true, data: within }))).filters).toHaveLength(
      500,
    );
    const beyond = { ...data, filters: Array.from({ length: 30_000 }, () => filter) };
    await expect(readResponse(Response.json({ ok: true, data: beyond }))).rejects.toThrow(
      INVALID_ANSWER,
    );
    const longName = { ...data, sorting: [{ column: 'x'.repeat(256), direction: 'asc' }] };
    await expect(readResponse(Response.json({ ok: true, data: longName }))).rejects.toThrow(
      INVALID_ANSWER,
    );
  });

  test('reads the hidden columns when they come, as column ids within the same caps', async () => {
    const read = (hiddenColumns: unknown) =>
      readResponse(Response.json({ ok: true, data: { ...data, hiddenColumns } }));
    expect(await readResponse(Response.json({ ok: true, data }))).not.toHaveProperty(
      'hiddenColumns',
    );
    expect((await read([])).hiddenColumns).toEqual([]);
    expect((await read(['price', 'brand'])).hiddenColumns).toEqual(['price', 'brand']);
    const ids = Array.from({ length: 500 }, (_, index) => `c${index}`);
    expect((await read(ids)).hiddenColumns).toEqual(ids);
    expect((await read(['x'.repeat(255)])).hiddenColumns).toEqual(['x'.repeat(255)]);
    for (const wrong of ['price', null, {}, [1], [null], [...ids, 'c500'], ['x'.repeat(256)]]) {
      await expect(read(wrong)).rejects.toMatchObject({
        message: INVALID_ANSWER,
        code: INVALID_ANSWER_CODE,
      });
    }
  });

  test('rejects an interrupted body', async () => {
    const body = new ReadableStream({
      start: (controller) => controller.error(new Error('reset')),
    });
    await expect(readResponse(new Response(body))).rejects.toMatchObject({
      message: CONNECTION_FAILED,
      code: CONNECTION_FAILED_CODE,
    });
  });
});

// The gateway's codes (`errorCodeSchema` on the server).
const GATEWAY = [
  'invalid_request',
  'invalid_api_key',
  'origin_not_allowed',
  'unauthorized',
  'unauthenticated_user',
  'forbidden',
  'not_found',
  'rate_limited',
  'quota_exceeded',
  'billing_limit_exceeded',
  'query_not_understood',
  'context_too_large',
  'upstream_unavailable',
  'internal_error',
  'version_conflict',
  'action_refused',
];

test("every exported code is lower snake case, and only the sign-in one is the gateway's", () => {
  const codes = Object.fromEntries(Object.entries(api).filter(([name]) => name.endsWith('_CODE')));
  expect(codes).toEqual({
    UNAUTHENTICATED_USER_CODE: 'unauthenticated_user',
    CONNECTION_FAILED_CODE: 'connection_failed',
    NOT_JSON_CODE: 'not_json',
    INVALID_ANSWER_CODE: 'invalid_answer',
    UNEXPECTED_ERROR_CODE: 'unexpected_error',
    CANNOT_APPLY_CODE: 'cannot_apply',
  });
  for (const [name, code] of Object.entries(codes)) {
    expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    // Shared on purpose: "not signed in" is one code, whether the helper or the gateway finds it.
    if (name === 'UNAUTHENTICATED_USER_CODE') expect(GATEWAY).toContain(code);
    else expect(GATEWAY).not.toContain(code);
  }
});

test('getToken may give nothing, at once or later, as auth libraries do', async () => {
  // A type error here means a signed-out user's `null` no longer compiles.
  const nothing: NonNullable<RequestOptions['getToken']>[] = [
    () => null,
    () => undefined,
    async () => null,
    async () => undefined,
  ];
  for (const getToken of nothing) {
    await expect(requestHeaders({ getToken })).rejects.toMatchObject({
      message: UNAUTHENTICATED_USER,
      code: UNAUTHENTICATED_USER_CODE,
    });
  }
  const signedIn: RequestOptions = { getToken: async (): Promise<string | null> => 'tok' };
  expect((await requestHeaders(signedIn)).authorization).toBe('Bearer tok');
});

test('every sentence is exported beside its code, as <NAME> and <NAME>_CODE', () => {
  const sentences = Object.entries(api).filter(
    ([name, value]) => typeof value === 'string' && !name.endsWith('_CODE'),
  );
  expect(sentences.map(([name]) => name).sort()).toEqual([
    'CONNECTION_FAILED',
    'INVALID_ANSWER',
    'NOT_JSON',
    'UNAUTHENTICATED_USER',
  ]);
  for (const [name] of sentences) expect(Object.keys(api)).toContain(`${name}_CODE`);
});

test('each internal export says, where editors show it, that it is not public', async () => {
  const internal = await import('./internal');
  const source = ['./request.ts', './response.ts']
    .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
    .join('\n');
  const names = Object.keys(internal);
  expect(names.length).toBeGreaterThanOrEqual(5);
  for (const name of names) {
    const doc = new RegExp(
      `/\\*\\*((?:(?!\\*/)[\\s\\S])*)\\*/\\s*export (?:async )?function ${name}\\b`,
    ).exec(source);
    expect(doc?.[1], name).toContain('Not public');
  }
});
