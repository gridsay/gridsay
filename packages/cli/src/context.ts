import { spawn } from 'node:child_process';
import os from 'node:os';
import { createInterface } from 'node:readline/promises';

export type RunResult = { code: number | null; stdout: string; stderr: string };

/** Everything the tool touches outside its own code, so tests can replace each part. */
export type Context = {
  env: Record<string, string | undefined>;
  cwd: string;
  platform: NodeJS.Platform;
  homedir: string;
  hostname: string;
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
  /** stdin and stdout are both terminals: a person can answer questions. */
  interactive: boolean;
  /** stdout is a terminal: opening the browser is welcome. */
  stdoutIsTTY: boolean;
  fetch: typeof fetch;
  now: () => number;
  /** A signal that aborts after `ms`; bounds each request. */
  abortAfter: (ms: number) => AbortSignal;
  sleep: (ms: number) => Promise<void>;
  run: (
    command: string,
    args: readonly string[],
    options: { cwd: string; timeoutMs: number },
  ) => Promise<RunResult>;
  ask: (question: string) => Promise<string>;
  openUrl: (url: string) => void;
};

/** The environment a child process gets: the tool's own, without any GRIDSAY_* variable. */
export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^gridsay_/i.test(name)));
}

/** Runs a command; its output is returned for the tool to inspect, never to print. */
export function runCommand(
  command: string,
  args: readonly string[],
  options: { cwd: string; timeoutMs: number },
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeoutMs,
      env: childEnv(),
      // npm, pnpm and yarn are .cmd shims on Windows.
      shell: process.platform === 'win32',
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => resolve({ code: null, stdout, stderr: error.message }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** The command that opens a link in the browser, without a shell that could read it as code. */
export function opener(platform: NodeJS.Platform, url: string): [string, string[]] {
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return ['xdg-open', [url]];
}

function openUrl(url: string) {
  const [command, args] = opener(process.platform, url);
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, env: childEnv() });
    child.on('error', () => {});
    child.unref();
  } catch {
    // The link is printed as well; a missing opener is not a failure.
  }
}

export function nodeContext(): Context {
  return {
    env: process.env,
    cwd: process.cwd(),
    platform: process.platform,
    homedir: os.homedir(),
    hostname: os.hostname(),
    stdout: process.stdout,
    stderr: process.stderr,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    stdoutIsTTY: Boolean(process.stdout.isTTY),
    fetch: globalThis.fetch,
    now: Date.now,
    abortAfter: (ms) => AbortSignal.timeout(ms),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    run: runCommand,
    async ask(question) {
      const readline = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await readline.question(question);
      } finally {
        readline.close();
      }
    },
    openUrl,
  };
}
