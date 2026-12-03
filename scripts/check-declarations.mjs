// Run after the build, before or after `changeset version`. Exits 1 when a patch release, or a
// package not being released, would ship declarations that differ from npm's, and when the
// registry cannot be asked (only a 404 counts as "not on the registry").
import { fileURLToPath } from 'node:url';
import { checkDeclarations, pnpmRegistry } from './declarations.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
try {
  const failures = await checkDeclarations(root, pnpmRegistry());
  if (failures.length > 0) process.exit(1);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
