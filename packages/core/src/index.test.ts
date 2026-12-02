import { describe, expect, test } from 'vitest';
import {
  CONNECTION_FAILED,
  INVALID_ANSWER,
  NOT_JSON,
  type PromptData,
  promptOptionsOf,
  readResponse,
  requestHeaders,
  SIGN_IN,
} from './index';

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

  test('rejects an interrupted body', async () => {
    const body = new ReadableStream({
      start: (controller) => controller.error(new Error('reset')),
    });
    await expect(readResponse(new Response(body))).rejects.toThrow(CONNECTION_FAILED);
  });
});
