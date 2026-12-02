import { spawn } from 'node:child_process';
import os from 'node:os';
import { createInterface } from 'node:readline/promises';
import { opener, programEnv, untrustedRoots } from './programs';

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

/**
 * Runs a program by its full path (see findProgram), with no shell and an allow-listed
 * environment. Its output is returned for the tool to inspect, never to print.
 */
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
      env: programEnv(process.env, process.platform),
      shell: false,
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
  const command = opener(
    process.platform,
    url,
    process.env,
    untrustedRoots(process.cwd(), os.homedir()),
  );
  if (!command) return;
  try {
    // Started from outside the project, so nothing there is looked up or loaded.
    const child = spawn(command[0], command[1], {
      cwd: os.tmpdir(),
      stdio: 'ignore',
      detached: true,
      shell: false,
      env: programEnv(process.env, process.platform, [
        'DISPLAY',
        'WAYLAND_DISPLAY',
        'XDG_RUNTIME_DIR',
        'DBUS_SESSION_BUS_ADDRESS',
      ]),
    });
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
