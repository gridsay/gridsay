import { existsSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { credentialsPath } from './credentials';
import { createHarness, type Harness, SITE } from './testing/harness';

let harness: Harness;
afterEach(() => {
  harness.expectNoSecrets();
  vi.restoreAllMocks();
});

describe('verify', () => {
  test('an answered question: exits 0', async () => {
    harness = createHarness();
    await harness.signIn();
    harness.state.onSleep = (count) => {
      if (count === 3) harness.fake.control.answerQuestion();
    };
    expect(await harness.run('verify', '--json')).toBe(0);
    expect(harness.json()).toMatchObject({ ok: true, command: 'verify', status: 'answered' });
  });

  test('a refusal: exits 10 at --timeout with the latest refusal and what to change', async () => {
    harness = createHarness();
    await harness.signIn();
    harness.fake.control.refuseQuestion({
      status: 403,
      code: 'origin_not_allowed',
      detail: 'Add http://localhost:3000 to the key’s allowed origins.',
    });
    expect(await harness.run('verify', '--json', '--timeout', '20')).toBe(10);
    expect(harness.json()).toMatchObject({
      ok: false,
      code: 'timeout',
      external: { latestRefusal: { status: 403, code: 'origin_not_allowed' } },
    });
    expect(await harness.run('verify', '--timeout', '5')).toBe(10);
    expect(harness.stderr).toContain('with HTTP 403 (origin_not_allowed)');
    expect(harness.stderr).toContain(
      'Reason from localhost:8797: "Add http://localhost:3000 to the key’s allowed origins."',
    );
  });

  test('nothing at all: exits 10 and says what to check', async () => {
    harness = createHarness();
    await harness.signIn();
    expect(await harness.run('verify', '--json', '--timeout', '10')).toBe(10);
    expect(harness.json()).toMatchObject({ code: 'timeout', external: { latestRefusal: null } });
  });

  test('after the hour: exits 3 and forgets the token', async () => {
    harness = createHarness();
    await harness.signIn();
    harness.advance(3600_000);
    expect(await harness.run('verify', '--json')).toBe(3);
    expect(harness.json()).toMatchObject({ code: 'not_signed_in' });
    expect(existsSync(credentialsPath(harness.ctx))).toBe(false);
  });
});

describe('logout', () => {
  test('revokes the token and deletes the file', async () => {
    harness = createHarness();
    await harness.signIn();
    const token = [...harness.secrets].find((secret) => secret.startsWith('cli_gs_'));
    expect(await harness.run('logout', '--json')).toBe(0);
    expect(harness.json()).toEqual({
      ok: true,
      command: 'logout',
      status: 'signed_out',
      token: 'saved',
      revoked: true,
      serverReached: true,
      savedSignIn: 'removed',
    });
    expect(existsSync(credentialsPath(harness.ctx))).toBe(false);
    // The server no longer accepts it.
    harness.ctx.env.GRIDSAY_CLI_TOKEN = token;
    expect(await harness.run('whoami', '--json')).toBe(3);
    expect(harness.json()).toMatchObject({ code: 'unauthorized' });
  });

  test('a token revoked elsewhere is forgotten on its next use', async () => {
    harness = createHarness();
    await harness.signIn();
    const listed = await harness.fake.fetch(new Request(`${SITE}/api/console/cli/tokens`));
    const { data } = z
      .object({ data: z.object({ tokens: z.array(z.object({ id: z.string() })) }) })
      .parse(await listed.json());
    harness.fake.control.revokeAsStaff(data.tokens[0]?.id ?? '');
    expect(await harness.run('keys', '--json')).toBe(3);
    expect(existsSync(credentialsPath(harness.ctx))).toBe(false);
    expect(await harness.run('logout', '--json')).toBe(0);
    expect(harness.json()).toMatchObject({ revoked: false });
  });
});

describe('whoami and keys', () => {
  test('not signed in: exits 3', async () => {
    harness = createHarness();
    expect(await harness.run('whoami', '--json')).toBe(3);
    expect(harness.json()).toMatchObject({ code: 'not_signed_in' });
  });

  test('lists keys by name and prefix only', async () => {
    harness = createHarness();
    await harness.signIn();
    expect(await harness.run('whoami', '--json')).toBe(0);
    expect(harness.json()).toMatchObject({ external: { organizationName: 'Acme' } });
    expect(await harness.run('keys', '--json')).toBe(0);
    expect(harness.json()).toEqual({ ok: true, command: 'keys', keys: [] });
  });
});

describe('usage', () => {
  test('an unknown command or flag exits 2; --help and --version exit 0', async () => {
    harness = createHarness();
    expect(await harness.run('deploy', '--json')).toBe(2);
    expect(harness.json()).toMatchObject({ code: 'usage', command: null });
    expect(await harness.run('init', '--api-url', 'https://evil.example')).toBe(2);
    expect(harness.stderr).toContain("Unknown option '--api-url'");
    expect(await harness.run('--help')).toBe(0);
    expect(harness.stdout).toContain('Usage: gridsay <command>');
    expect(await harness.run('--version')).toBe(0);
    expect(harness.stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
  });

  test('an unexpected failure: a sentence, the stack only with --debug', async () => {
    harness = createHarness();
    await harness.signIn();
    harness.ctx.fetch = () => {
      throw new RangeError('boom');
    };
    harness.ctx.now = () => {
      throw new RangeError('boom');
    };
    expect(await harness.run('whoami')).toBe(1);
    expect(harness.stderr).toContain('Something unexpected went wrong.');
    expect(harness.stderr).not.toContain('RangeError');
    expect(await harness.run('whoami', '--debug')).toBe(1);
    expect(harness.stderr).toContain('RangeError: boom');
  });
});
