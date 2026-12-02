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
