import { describe, expect, test } from 'vitest';
import {
  CONNECTION_FAILED,
  GridsayError,
  INVALID_ANSWER,
  NOT_JSON,
  type PromptData,
  SIGN_IN,
} from './index';
import { promptOptionsOf, readResponse, requestHeaders } from './internal';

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
    await expect(requestHeaders({ getToken })).rejects.toThrow(SIGN_IN);
    await expect(requestHeaders({ getToken })).rejects.toBeInstanceOf(GridsayError);
  });
});

test('promptOptionsOf sends only the options that are set', () => {
  expect(promptOptionsOf({})).toEqual({});
  expect(promptOptionsOf({ privateMode: false, referenceId: 'u1' })).toEqual({
    privateMode: false,
    metadata: { referenceId: 'u1' },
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

  test('rejects a body that is not JSON, or not an answer', async () => {
    await expect(readResponse(new Response('<html>'))).rejects.toThrow(NOT_JSON);
    await expect(readResponse(Response.json({ ok: true, data: {} }))).rejects.toThrow(
      INVALID_ANSWER,
    );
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

  test('rejects an interrupted body', async () => {
    const body = new ReadableStream({
      start: (controller) => controller.error(new Error('reset')),
    });
    await expect(readResponse(new Response(body))).rejects.toThrow(CONNECTION_FAILED);
  });
});
