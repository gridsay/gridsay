import type { GridApi } from 'ag-grid-community';
import { createAgGridAssistant } from '../dist/index.js';

declare const api: GridApi<{ id: string }>;
createAgGridAssistant(api, { url: '/api/prompt' });
