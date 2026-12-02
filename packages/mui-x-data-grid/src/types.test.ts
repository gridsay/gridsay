import type { DataGridPremiumProps, useGridApiRef } from '@mui/x-data-grid-premium';
import { expect, test } from 'vitest';
import { createPromptResolver, type PromptResolverOptions } from './index';

// Compile-time checks, run by `tsc` against the grid's types at the tested version (devDependencies):
// if the grid's `onPrompt` or its API stops fitting what this package declares, typecheck fails.
const onPrompt: NonNullable<DataGridPremiumProps['onPrompt']> = createPromptResolver({ url: '/r' });
const withApiRef = (apiRef: ReturnType<typeof useGridApiRef>): PromptResolverOptions => ({
  url: '/r',
  apiRef,
});

test("the package's own types fit the grid's onPrompt and apiRef", () => {
  expect(typeof onPrompt).toBe('function');
  expect(withApiRef({ current: null }).apiRef?.current).toBeNull();
});
