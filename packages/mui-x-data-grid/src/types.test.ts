import type {
  DataGridPremiumProps,
  GridApiPremium,
  GridApiPro,
  unstable_gridDefaultPromptResolver,
  useGridApiRef,
} from '@mui/x-data-grid-premium';
import type { RefObject } from 'react';
import { expect, test } from 'vitest';
import { createPromptResolver, type PromptResolver, type PromptResolverOptions } from './index';

// Compile-time checks, run by `tsc` against the grid's types at the tested version (devDependencies):
// if the grid's `onPrompt` or its API stops fitting what this package declares, typecheck fails.
type GridOnPrompt = NonNullable<DataGridPremiumProps['onPrompt']>;
const onPrompt: GridOnPrompt = createPromptResolver({ url: '/r' });
const withApiRef = (apiRef: ReturnType<typeof useGridApiRef>): PromptResolverOptions => ({
  url: '/r',
  apiRef,
});

// What 0.1.0, whose `PromptResolver` was the grid's own type, let callers write; it still compiles.
const fromGrid = (resolver: GridOnPrompt): PromptResolver => resolver;
// The stock resolver as the grid's docs wrap it (it takes a url first, so it never fit unwrapped).
const fromStock =
  (stock: typeof unstable_gridDefaultPromptResolver): PromptResolver =>
  (query, context, conversationId) =>
    stock('/api/ai-assistant', query, context, conversationId);
const premiumRef = (apiRef: RefObject<GridApiPremium>): PromptResolverOptions => ({
  url: '/r',
  apiRef,
});

// As in 0.1.0, a Data Grid Pro ref is not accepted: the helper drives Premium-only features.
const proRef = (apiRef: RefObject<GridApiPro>): PromptResolverOptions => ({
  url: '/r',
  // @ts-expect-error GridApiPro lacks what the helper drives (aggregation, pivoting).
  apiRef,
});

test("the package's own types fit the grid's onPrompt and apiRef", () => {
  expect(typeof onPrompt).toBe('function');
  expect(withApiRef({ current: null }).apiRef?.current).toBeNull();
  expect([fromGrid, fromStock, premiumRef, proRef]).toHaveLength(4);
});
