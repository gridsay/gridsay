import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Context } from '../context';
import { CliError } from '../errors';
import { repositoryRoot } from '../paths';
import { findProgram, untrustedRoots } from '../programs';
import { appendToFile, destination } from '../safe-fs';

export type IgnoreStatus =
  /** In a git repository, and git answered. */
  | { kind: 'git'; ignored: boolean; tracked: boolean }
  /** Not in a git repository: .gitignore read by the tool itself. */
  | { kind: 'none'; ignored: boolean; tracked: false }
  /** In a git repository, but git could not be run or failed: nothing is known. */
  | { kind: 'failed'; ignored: false; tracked: false };

/**
 * Runs git found outside the project and its repository. A bare repository is used only when
 * named, so a committed bare layout in the project cannot answer, and fsmonitor, which would run
 * a program the repository's config names, is off.
 */
function gitRunner(ctx: Context, root: string, repository: string) {
  const program = findProgram('git', ctx.env, ctx.platform, untrustedRoots(root));
  if (!program) return null;
  // Told which repository to use, git does not search: a layout planted on the way up is never
  // read, whatever git's version.
  const location = [`--git-dir=${path.join(repository, '.git')}`, `--work-tree=${repository}`];
  return (args: string[]) =>
    ctx.run(
      program,
      [...location, '-c', 'safe.bareRepository=explicit', '-c', 'core.fsmonitor=false', ...args],
      { cwd: root, timeoutMs: 15_000 },
    );
}

/** A small reading of .gitignore for projects outside git: plain names and `*` globs. */
function ignoredByFile(text: string, file: string): boolean {
  let ignored = false;
  for (const raw of text.split(/\r?\n/)) {
    // git keeps leading spaces as part of the pattern; only trailing ones are dropped.
    const line = raw.trimEnd();
    if (line === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    // A rule ending in a slash matches folders only, never a file.
    if (line.endsWith('/')) continue;
    const pattern = (negated ? line.slice(1) : line).replace(/^\//, '');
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
  const repository = repositoryRoot(root);
  if (!repository) {
    const gitignore = destination(root, '.gitignore');
    const text = gitignore.exists ? await readFile(gitignore.real, 'utf8') : '';
    return { kind: 'none', ignored: ignoredByFile(text, file), tracked: false };
  }
  const failed = { kind: 'failed', ignored: false, tracked: false } as const;
  const git = gitRunner(ctx, root, repository);
  if (!git) return failed;
  // git must be answering for the repository the tool found, and no other.
  const top = await git(['rev-parse', '--show-toplevel']);
  if (top.code !== 0 || !sameFolder(top.stdout.trim(), repository)) return failed;
  const tracked = await git(['ls-files', '--error-unmatch', '--', file]);
  const check = await git(['check-ignore', '-q', '--', file]);
  if ((tracked.code !== 0 && tracked.code !== 1) || (check.code !== 0 && check.code !== 1))
    return failed;
  return { kind: 'git', ignored: check.code === 0, tracked: tracked.code === 0 };
}

function sameFolder(reported: string, expected: string): boolean {
  try {
    return realpathSync(reported) === expected;
  } catch {
    return false;
  }
}

export function refuseGitFailed(file: string): CliError {
  return new CliError(
    'git_unavailable',
    `This project is in a git repository, but git could not be run from outside the project, or answered for another repository, so init cannot check that ${file} stays out of commits. Install git, check the repository, then run init again.`,
  );
}

export function refuseTracked(file: string): CliError {
  return new CliError(
    'env_not_ignored',
    `${file} is committed to git, so a secret written there would be too. Pass --env .env.local, or untrack it with \`git rm --cached ${file}\` and add it to .gitignore.`,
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
