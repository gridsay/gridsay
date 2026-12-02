import { copyFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { credentialsPath } from './credentials';
import { createFakeCliAuth } from './testing/fake-cli-auth';
import { createHarness, type Harness } from './testing/harness';

let harness: Harness;
afterEach(() => {
  harness.expectNoSecrets();
  vi.restoreAllMocks();
});

describe('login', () => {
  test('approved: saves the token in a file only the user can read, outside the project', async () => {
    harness = createHarness();
    harness.state.onSleep = () => harness.fake.control.approve(harness.userCode);
    expect(await harness.run('login', '--json')).toBe(0);
    expect(harness.json()).toEqual({
      ok: true,
      command: 'login',
      status: 'approved',
      organization: { id: 'org_acme' },
      expiresAt: '2026-12-02T11:00:05.000Z',
      external: { organizationName: 'Acme', userEmail: 'dev@example.com' },
    });
    // The person sees the code and link even in JSON mode, on stderr.
    expect(harness.stderr).toContain(harness.userCode);
    const file = credentialsPath(harness.ctx);
    expect(file).toBe(path.join(harness.home, 'config', 'gridsay', 'credentials.json'));
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).not.toContain('deviceCode');

    expect(await harness.run('whoami')).toBe(0);
    expect(harness.stdout).toContain('Organization (from localhost:8797): "Acme"');
    expect(harness.stdout).toContain('Account (from localhost:8797): "dev@example.com"');
  });

  test('denied: exits 4 and keeps nothing', async () => {
    harness = createHarness();
    harness.state.onSleep = () => harness.fake.control.deny(harness.userCode);
    expect(await harness.run('login', '--json')).toBe(4);
    expect(harness.json()).toMatchObject({ ok: false, command: 'login', code: 'denied' });
    expect(existsSync(credentialsPath(harness.ctx))).toBe(false);
  });

  test('expired: exits 5 and says to start again', async () => {
    harness = createHarness();
    harness.state.onSleep = () => harness.fake.control.expire(harness.userCode);
    expect(await harness.run('login')).toBe(5);
    expect(harness.stderr).toContain('Run `gridsay login` to start again.');
  });

  test('a code used twice: the second redemption is invalid, exit 5', async () => {
    harness = createHarness();
    expect(await harness.run('login', '--no-wait', '--json')).toBe(0);
    expect(harness.json()).toMatchObject({ status: 'pending', userCode: harness.userCode });
    const file = credentialsPath(harness.ctx);
    copyFileSync(file, `${file}.copy`);
    harness.fake.control.approve(harness.userCode);
    expect(await harness.run('login', '--continue', '--json')).toBe(0);
    // Another copy of the same pending sign-in polls the code the first one redeemed.
    copyFileSync(`${file}.copy`, file);
    harness.advance(60_000);
    expect(await harness.run('login', '--continue', '--json')).toBe(5);
    expect(harness.json()).toMatchObject({ code: 'invalid_code' });
  });

  test('told to slow down, it polls at the new interval', async () => {
    harness = createHarness();
    // The first two polls come 2.5 seconds apart: too soon.
    harness.state.sleepShare = 0.5;
    harness.state.onSleep = (count) => {
      if (count === 2) harness.state.sleepShare = 1;
      if (count === 3) harness.fake.control.approve(harness.userCode);
    };
    expect(await harness.run('login', '--json')).toBe(0);
    expect(harness.sleeps).toEqual([5000, 5000, 10_000]);
  });

  test('a network failure mid-way: one is retried; a lasting one exits 8 and --continue resumes', async () => {
    harness = createHarness();
    let failures = 1;
    harness.state.intercept = (pathname) => {
      if (pathname === '/api/cli/token' && failures-- > 0) throw new TypeError('fetch failed');
      return undefined;
    };
    harness.state.onSleep = (count) => {
      if (count === 2) harness.fake.control.approve(harness.userCode);
    };
    expect(await harness.run('login', '--json')).toBe(0);

    harness = createHarness();
    failures = Number.POSITIVE_INFINITY;
    harness.state.intercept = (pathname) => {
      if (pathname === '/api/cli/token' && failures-- > 0) throw new TypeError('fetch failed');
      return undefined;
    };
    expect(await harness.run('login', '--json')).toBe(8);
    expect(harness.json()).toMatchObject({
      code: 'network',
      pending: { userCode: harness.userCode },
    });
    failures = 0;
    harness.fake.control.approve(harness.userCode);
    expect(await harness.run('login', '--continue', '--json')).toBe(0);
    expect(harness.json()).toMatchObject({ status: 'approved' });
  });

  test('--timeout: exits 10 with the sign-in to show again', async () => {
    harness = createHarness();
    expect(await harness.run('login', '--json', '--timeout', '12')).toBe(10);
    expect(harness.json()).toMatchObject({
      code: 'timeout',
      pending: { userCode: harness.userCode },
    });
  });

  test('rate limited: exits 8 with the wait', async () => {
    harness = createHarness({ fake: { startLimit: 0 } });
    expect(await harness.run('login', '--no-wait', '--json')).toBe(8);
    expect(harness.json()).toMatchObject({ code: 'rate_limited', retryAfter: 600 });
  });

  test('refuses a sign-in link to another site', async () => {
    harness = createHarness({ fake: { appUrl: 'https://gridsay.example.net' } });
    expect(await harness.run('login', '--json')).toBe(8);
    expect(harness.json()).toMatchObject({ code: 'invalid_response' });
    expect(harness.stdout).not.toContain('gridsay.example.net/app');
  });

  test('--continue with nothing started exits 5', async () => {
    harness = createHarness();
    expect(await harness.run('login', '--continue')).toBe(5);
  });
});

describe('the site', () => {
  test('is reached over real HTTP, and only from GRIDSAY_API_URL', async () => {
    harness = createHarness();
    let fake = createFakeCliAuth();
    const server = createServer(async (incoming, outgoing) => {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const response = await fake.fetch(
        new Request(`http://localhost${incoming.url}`, {
          method: incoming.method,
          headers: { 'content-type': 'application/json' },
          body: incoming.method === 'POST' ? Buffer.concat(chunks) : undefined,
        }),
      );
      outgoing.writeHead(response.status, { 'content-type': 'application/json' });
      outgoing.end(await response.text());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('No port');
    const port = address.port;
    fake = createFakeCliAuth({ appUrl: `http://127.0.0.1:${port}` });
    try {
      harness.ctx.env.GRIDSAY_API_URL = `http://127.0.0.1:${port}`;
      harness.ctx.fetch = globalThis.fetch;
      // A real request needs the real time limit, not the harness's few milliseconds.
      harness.ctx.abortAfter = (ms) => AbortSignal.timeout(ms);
      expect(await harness.run('login', '--no-wait', '--json')).toBe(0);
      expect(harness.stderr).toContain(`Using http://127.0.0.1:${port}`);
    } finally {
      server.close();
    }
  });

  test('refuses plain http to anything but localhost', async () => {
    harness = createHarness();
    harness.ctx.env.GRIDSAY_API_URL = 'http://gridsay.example.net';
    expect(await harness.run('whoami', '--json')).toBe(2);
    expect(harness.json()).toMatchObject({ code: 'usage' });
  });
});
