import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { App } from './App';

test('the installed tarball renders useTable with useTableAssistant', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    root.render(<App />);
    await vi.waitFor(() => {
      expect(container.textContent).toBe('ReadyLampDesk');
      expect(container.querySelectorAll('li')).toHaveLength(2);
    });
  } finally {
    root.unmount();
  }
});
