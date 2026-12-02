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
  sleep: (ms: number) => Promise<void>;
  run: (
    command: string,
    args: readonly string[],
    options: { cwd: string; timeoutMs: number },
  ) => Promise<RunResult>;
  ask: (question: string) => Promise<string>;
  openUrl: (url: string) => void;
};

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

function openUrl(url: string) {
  let command = 'xdg-open';
  let args = [url];
  if (process.platform === 'darwin') command = 'open';
  if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '""', url];
  }
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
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
