import { existsSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Context } from '../context';
import { CliError } from '../errors';

export type IgnoreStatus = {
  /** The project is inside a git work tree and git answered. */
  git: boolean;
  ignored: boolean;
  /** Already committed: ignoring it now would not untrack it. */
  tracked: boolean;
};

const git = (ctx: Context, root: string, args: string[]) =>
  ctx.run('git', args, { cwd: root, timeoutMs: 15_000 });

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

export async function ignoreStatus(
  ctx: Context,
  root: string,
  file: string,
): Promise<IgnoreStatus> {
  const inside = await git(ctx, root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code === 0 && inside.stdout.trim() === 'true') {
    const tracked = await git(ctx, root, ['ls-files', '--error-unmatch', '--', file]);
    const check = await git(ctx, root, ['check-ignore', '-q', '--', file]);
    if (check.code === 0 || check.code === 1)
      return { git: true, ignored: check.code === 0, tracked: tracked.code === 0 };
  }
  const gitignore = path.join(root, '.gitignore');
  const text = existsSync(gitignore) ? await readFile(gitignore, 'utf8') : '';
  return { git: false, ignored: ignoredByFile(text, file), tracked: false };
}

export function refuseTracked(file: string): CliError {
  return new CliError(
    'env_not_ignored',
    `${file} is committed to git, so a secret written there would be too. Pass --env-file .env.local, or untrack it with \`git rm --cached ${file}\` and add it to .gitignore.`,
  );
}

/** Adds `line` to the project's .gitignore, creating it if needed, then checks git agrees. */
export async function addToGitignore(ctx: Context, root: string, file: string, line: string) {
  const gitignore = path.join(root, '.gitignore');
  const text = existsSync(gitignore) ? await readFile(gitignore, 'utf8') : '';
  const separator = text === '' || text.endsWith('\n') ? '' : '\n';
  await appendFile(gitignore, `${separator}${line}\n`);
  const after = await ignoreStatus(ctx, root, file);
  if (!after.ignored)
    throw new CliError(
      'env_not_ignored',
      `Added ${line} to .gitignore, but git still does not ignore ${file} (another rule may un-ignore it). Fix .gitignore, then run init again.`,
    );
}
