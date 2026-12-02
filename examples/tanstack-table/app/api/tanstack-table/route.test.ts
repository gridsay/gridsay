import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterEach, expect, test, vi } from 'vitest';
import { POST } from './route';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function ask(nodeEnv: 'development' | 'production') {
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('GRIDSAY_URL', 'https://api.gridsay.com');
  vi.stubEnv('GRIDSAY_SECRET_KEY', 'test-secret');
  return POST(
    new Request('http://localhost/api/tanstack-table', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'q' }),
    }),
  );
}

test('refuses in production until you add your sign-in check, and never calls Gridsay', async () => {
  const upstream = vi.spyOn(globalThis, 'fetch');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await ask('production');
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({
    ok: false,
    code: 'unauthenticated_user',
    statusCode: 401,
  });
  expect(upstream).not.toHaveBeenCalled();
});

test('forwards to Gridsay with the secret key under next dev', async () => {
  const upstream = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ ok: true }, { status: 201 }));
  const response = await ask('development');
  expect(response.status).toBe(201);
  expect(upstream).toHaveBeenCalledWith(
    'https://api.gridsay.com/api/v1/datagrid/prompt',
    expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': 'test-secret' }) }),
  );
});

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port');
  return { server, url: `http://127.0.0.1:${address.port}` };
}

test('never sends the secret key on to where a redirect points', async () => {
  const keysElsewhere: (string | string[] | undefined)[] = [];
  const elsewhere = await listen((request, response) => {
    keysElsewhere.push(request.headers['x-api-key']);
    response.end('{}');
  });
  const gateway = await listen((_request, response) => {
    response.writeHead(307, { location: `${elsewhere.url}/collect` }).end();
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GRIDSAY_URL', gateway.url);
  vi.stubEnv('GRIDSAY_SECRET_KEY', 'test-secret');
  try {
    const response = await POST(
      new Request('http://localhost/api/tanstack-table', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'q' }),
      }),
    );
    expect(response.status).toBe(503);
    expect(keysElsewhere).toEqual([]);
  } finally {
    gateway.server.close();
    elsewhere.server.close();
  }
});
