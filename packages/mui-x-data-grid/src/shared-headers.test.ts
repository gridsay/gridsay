import * as core from '@gridsay/core/internal';
import { expect, test, vi } from 'vitest';
import { createPromptResolver } from './index';

vi.mock('@gridsay/core/internal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@gridsay/core/internal')>()),
  requestHeaders: vi.fn(async () => ({ 'x-shared': 'yes' })),
}));

test('the MUI resolver uses the shared request headers', async () => {
  const sent: RequestInit[] = [];
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    sent.push(init ?? {});
    return Response.json(
      {
        ok: true,
        data: {
          conversationId: 'mui',
          select: -1,
          filters: [],
          filterOperator: 'and',
          aggregation: {},
          sorting: [],
          grouping: [],
          pivoting: {},
          chart: null,
        },
      },
      { status: 201 },
    );
  });
  try {
    await createPromptResolver({ url: '/api/mui' })('q', '[]');
    expect(core.requestHeaders).toHaveBeenCalledTimes(1);
    expect(new Headers(sent[0]?.headers).get('x-shared')).toBe('yes');
  } finally {
    fetch.mockRestore();
  }
});
