import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** True when `target` is `directory` or inside it. Both must be absolute. */
export function isInside(directory: string, target: string): boolean {
  const relative = path.relative(directory, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** A project-relative path with forward slashes, as printed and as written to .gitignore. */
export function toPosix(relative: string): string {
  return relative.split(path.sep).join('/');
}

/** The nearest folder, from `directory` up, that holds `.git`: where git's repository is. */
export function repositoryRoot(directory: string): string | null {
  for (let current = realpathSync(directory); ; current = path.dirname(current)) {
    if (existsSync(path.join(current, '.git'))) return current;
    if (path.dirname(current) === current) return null;
  }
}

/** The nearest project (a `package.json`) and git repository around `cwd`, by real path. */
export function enclosingRoots(cwd: string): string[] {
  const start = realpathSync(cwd);
  const roots = new Set<string>();
  for (let current = start; ; current = path.dirname(current)) {
    if (existsSync(path.join(current, 'package.json'))) {
      roots.add(current);
      break;
    }
    if (path.dirname(current) === current) break;
  }
  const repository = repositoryRoot(start);
  if (repository) roots.add(repository);
  return [...roots];
}
