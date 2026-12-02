import type { DataGridPremiumProps, useGridApiRef } from '@mui/x-data-grid-premium';
import { createPromptResolver, type PromptResolverOptions } from '../dist/index.js';

// What the package declares must fit the grid's own `onPrompt` and `useGridApiRef()`.
export const onPrompt: NonNullable<DataGridPremiumProps['onPrompt']> = createPromptResolver({
  url: '/api/ai-assistant',
});
export const withApiRef = (apiRef: ReturnType<typeof useGridApiRef>): PromptResolverOptions => ({
  url: '/api/ai-assistant',
  apiRef,
});
