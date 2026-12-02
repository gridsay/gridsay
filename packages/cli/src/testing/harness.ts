import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, vi } from 'vitest';
import { type Context, type RunResult, runCommand } from '../context';
import { main } from '../main';
import { type Output, outputSchema } from '../output-schema';
import { createFakeCliAuth, type FakeCliAuthOptions } from './fake-cli-auth';

export const SITE = 'http://localhost:8797';
export const GATEWAY = 'https://api.gridsay.com';

export type Harness = ReturnType<typeof createHarness>;

/**
 * The tool run in-process against the fake server, with a clock that only moves when the tool
 * sleeps. Every secret the fake hands out is recorded, and `expectNoSecrets` checks none of them
 * reached any output stream: the context's, process.stdout/stderr, or console.
 */
export function createHarness(options: { cwd?: string; fake?: FakeCliAuthOptions } = {}) {
  let clock = Date.parse('2026-12-02T10:00:00.000Z');
  const fake = createFakeCliAuth({
    now: () => clock,
    appUrl: SITE,
    gatewayUrl: GATEWAY,
    ...options.fake,
  });
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'gridsay-home-')));
  const secrets = new Set<string>();
  const printed: string[] = [];
  const requests: { method: string; path: string }[] = [];
  const installs: string[][] = [];
  const sleeps: number[] = [];
  let userCode = '';
  let stdout = '';
  let stderr = '';

  const state = {
    /** Called after each sleep, with the fake: approve, deny or answer here. */
    onSleep: (_count: number) => {},
    /** Replaces the fake for matching paths: return a response, or throw to fail the network. */
    intercept: (
      _path: string,
      _signal: AbortSignal | null,
    ): Response | Promise<Response> | undefined => undefined,
    /** What a package install answers; it runs when the tool runs the package manager. */
    install: (): RunResult => ({
      code: 1,
      stdout: '',
      stderr: 'ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/@gridsay%2fcli: Not Found - 404',
    }),
    /** Makes every git command fail as if git were not installed. */
    gitMissing: false,
    answers: [] as string[],
    /** Moves the clock by this share of each sleep; below 1 makes the tool poll too soon. */
    sleepShare: 1,
  };

  const record = (value: unknown) => {
    if (typeof value === 'string' && value.length >= 8) secrets.add(value);
  };

  const ctx: Context = {
    env: { GRIDSAY_API_URL: SITE, XDG_CONFIG_HOME: path.join(home, 'config') },
    cwd: options.cwd ?? realpathSync(mkdtempSync(path.join(tmpdir(), 'gridsay-cwd-'))),
    platform: process.platform,
    homedir: home,
    hostname: 'dev-laptop',
    stdout: {
      write: (text: string) => {
        stdout += text;
        printed.push(text);
      },
    },
    stderr: {
      write: (text: string) => {
        stderr += text;
        printed.push(text);
      },
    },
    interactive: false,
    stdoutIsTTY: false,
    async fetch(input, init) {
      const request = new Request(input, init);
      const url = new URL(request.url);
      requests.push({ method: request.method, path: url.pathname });
      const replaced = await state.intercept(url.pathname, init?.signal ?? null);
      const response = replaced ?? (await fake.fetch(request));
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => undefined);
      const data =
        typeof body === 'object' && body !== null && 'data' in body ? body.data : undefined;
      if (typeof data === 'object' && data !== null) {
        if ('deviceCode' in data) record(data.deviceCode);
        if ('token' in data) record(data.token);
        if ('key' in data) record(data.key);
        if ('userCode' in data && typeof data.userCode === 'string') userCode = data.userCode;
      }
      return response;
    },
    now: () => clock,
    // The clock is fake, so a request's time limit is cut to a few real milliseconds.
    abortAfter: (ms: number) => AbortSignal.timeout(Math.min(ms, 20)),
    async sleep(ms) {
      sleeps.push(ms);
      clock += Math.round(ms * state.sleepShare);
      state.onSleep(sleeps.length);
    },
    async run(command, args, runOptions) {
      // The developer's global excludes file would change what git ignores here.
      if (command === 'git' && state.gitMissing)
        return { code: null, stdout: '', stderr: 'spawn git ENOENT' };
      if (command === 'git')
        return runCommand(command, ['-c', 'core.excludesFile=/dev/null', ...args], runOptions);
      installs.push([command, ...args]);
      return state.install();
    },
    async ask(question) {
      printed.push(question);
      const answer = state.answers.shift();
      if (answer === undefined) throw new Error(`Unexpected question: ${question}`);
      return answer;
    },
    openUrl: () => {},
  };

  const spies = [
    vi.spyOn(process.stdout, 'write'),
    vi.spyOn(process.stderr, 'write'),
    vi.spyOn(console, 'log'),
    vi.spyOn(console, 'error'),
    vi.spyOn(console, 'warn'),
    vi.spyOn(console, 'info'),
    vi.spyOn(console, 'debug'),
  ];

  return {
    ctx,
    fake,
    state,
    home,
    requests,
    installs,
    sleeps,
    secrets,
    get userCode() {
      return userCode;
    },
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    advance(ms: number) {
      clock += ms;
    },
    async run(...argv: string[]) {
      stdout = '';
      stderr = '';
      return main(argv, ctx);
    },
    /** The one JSON object on stdout, checked against the published schema. */
    json(): Output {
      const lines = stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      return outputSchema.parse(JSON.parse(lines[0] ?? ''));
    },
    /** Signs in through the fake, approving at the first poll. */
    async signIn() {
      const previous = state.onSleep;
      state.onSleep = () => fake.control.approve(userCode);
      const code = await main(['login', '--json'], ctx);
      state.onSleep = previous;
      expect(code).toBe(0);
    },
    expectNoSecrets() {
      const everything = [
        printed.join(''),
        ...spies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' '))),
      ].join('\n');
      for (const secret of secrets) expect(everything).not.toContain(secret);
    },
  };
}

type FixtureOptions = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packageManager?: string;
  lockfile?: string;
  typescript?: boolean;
  dirs?: string[];
  files?: Record<string, string>;
  git?: boolean;
};

/** A project folder on disk, by default a Next.js App Router app in its own git repository. */
export function fixture(options: FixtureOptions = {}): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'gridsay-project-')));
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'app',
      private: true,
      ...(options.packageManager ? { packageManager: options.packageManager } : {}),
      dependencies: options.dependencies ?? { next: '16.4.6', react: '19.3.1' },
      devDependencies: options.devDependencies ?? {},
    }),
  );
  if (options.typescript !== false) writeFileSync(path.join(root, 'tsconfig.json'), '{}\n');
  if (options.lockfile) writeFileSync(path.join(root, options.lockfile), '');
  for (const dir of options.dirs ?? ['app']) mkdirSync(path.join(root, dir), { recursive: true });
  for (const [file, content] of Object.entries(options.files ?? {})) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  if (options.git !== false) git(root, 'init', '-q');
  return root;
}

export function git(root: string, ...args: string[]) {
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd: root,
    stdio: 'ignore',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  });
}
