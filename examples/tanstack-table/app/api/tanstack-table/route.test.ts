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
  expect(await response.json()).toMatchObject({ ok: false, code: 'unauthorized' });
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
