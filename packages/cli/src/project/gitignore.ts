import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Context } from '../context';
import { CliError } from '../errors';
import { appendToFile, destination } from '../safe-fs';

export type IgnoreStatus =
  /** In a git repository, and git answered. */
  | { kind: 'git'; ignored: boolean; tracked: boolean }
  /** Not in a git repository: .gitignore read by the tool itself. */
  | { kind: 'none'; ignored: boolean; tracked: false }
  /** In a git repository, but git could not be run or failed: nothing is known. */
  | { kind: 'failed'; ignored: false; tracked: false };

// fsmonitor would run a program the repository's config names.
const git = (ctx: Context, root: string, args: string[]) =>
  ctx.run('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, timeoutMs: 15_000 });

function inGitRepository(root: string): boolean {
  for (let directory = root; ; directory = path.dirname(directory)) {
    if (existsSync(path.join(directory, '.git'))) return true;
    if (path.dirname(directory) === directory) return false;
  }
}

/** A small reading of .gitignore for projects outside git: plain names and `*` globs. */
function ignoredByFile(text: string, file: string): boolean {
  let ignored = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const pattern = (negated ? line.slice(1) : line).replace(/^\//, '').replace(/\/$/, '');
    const regex = new RegExp(
      `^${pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replaceAll('*', '[^/]*')
        .replaceAll('?', '[^/]')}$`,
    );
    const anchored = line.replace(/^!/, '').startsWith('/') || pattern.includes('/');
    const name = anchored ? file : (file.split('/').at(-1) ?? file);
    if (regex.test(name)) ignored = !negated;
  }
  return ignored;
}

/** What git says about `file` (relative to the real root), told apart from git failing. */
export async function ignoreStatus(
  ctx: Context,
  root: string,
  file: string,
): Promise<IgnoreStatus> {
  if (!inGitRepository(root)) {
    const gitignore = destination(root, '.gitignore');
    const text = gitignore.exists ? await readFile(gitignore.real, 'utf8') : '';
    return { kind: 'none', ignored: ignoredByFile(text, file), tracked: false };
  }
  const failed = { kind: 'failed', ignored: false, tracked: false } as const;
  const inside = await git(ctx, root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') return failed;
  const tracked = await git(ctx, root, ['ls-files', '--error-unmatch', '--', file]);
  const check = await git(ctx, root, ['check-ignore', '-q', '--', file]);
  if ((tracked.code !== 0 && tracked.code !== 1) || (check.code !== 0 && check.code !== 1))
    return failed;
  return { kind: 'git', ignored: check.code === 0, tracked: tracked.code === 0 };
}

export function refuseGitFailed(file: string): CliError {
  return new CliError(
    'git_unavailable',
    `This project is in a git repository, but git could not be run, so init cannot check that ${file} stays out of commits. Install or repair git, then run init again.`,
  );
}

export function refuseTracked(file: string): CliError {
  return new CliError(
    'env_not_ignored',
    `${file} is committed to git, so a secret written there would be too. Pass --env-file .env.local, or untrack it with \`git rm --cached ${file}\` and add it to .gitignore.`,
  );
}

/** Adds `line` to the project's .gitignore, creating it if needed, then checks git agrees. */
export async function addToGitignore(ctx: Context, root: string, file: string, line: string) {
  const gitignore = destination(root, '.gitignore');
  const text = gitignore.exists ? await readFile(gitignore.real, 'utf8') : '';
  const separator = text === '' || text.endsWith('\n') ? '' : '\n';
  await appendToFile(root, gitignore, `${separator}${line}\n`);
  const after = await ignoreStatus(ctx, root, file);
  if (after.kind === 'failed') throw refuseGitFailed(file);
  if (!after.ignored)
    throw new CliError(
      'env_not_ignored',
      `Added ${line} to .gitignore, but git still does not ignore ${file} (another rule may un-ignore it). Fix .gitignore, then run init again.`,
    );
}
