'use client';

import { createPromptResolver } from '@gridsay/mui-x-data-grid';
import {
  DataGridPremium,
  GridAiAssistantPanel,
  type GridColDef,
  useGridApiRef,
} from '@mui/x-data-grid-premium';
import { LicenseInfo } from '@mui/x-license';
import { useMemo } from 'react';
import { departments, employees } from './employees';

// Optional. Without your own MUI X licence the grid shows MUI's watermark.
const licenseKey = process.env.NEXT_PUBLIC_MUI_X_LICENSE_KEY;
if (licenseKey) LicenseInfo.setLicenseKey(licenseKey);

const columns: GridColDef<(typeof employees)[number]>[] = [
  { field: 'id', headerName: 'ID', width: 65 },
  { field: 'name', headerName: 'Name', width: 195 },
  {
    field: 'department',
    headerName: 'Department',
    type: 'singleSelect',
    valueOptions: departments,
    width: 140,
  },
  { field: 'title', headerName: 'Title', width: 115 },
  { field: 'country', headerName: 'Country', width: 115 },
  { field: 'salary', headerName: 'Salary', type: 'number', width: 110 },
  { field: 'startDate', headerName: 'Start date', type: 'date', width: 120 },
  { field: 'remote', headerName: 'Remote', type: 'boolean', width: 85 },
  { field: 'rating', headerName: 'Rating', type: 'number', width: 80 },
];

export default function EmployeesPage() {
  const apiRef = useGridApiRef();
  const onPrompt = useMemo(
    () => createPromptResolver({ url: '/api/ai-assistant', apiRef }),
    [apiRef],
  );

  return (
    <main style={{ padding: 24 }}>
      <h1>Employee explorer</h1>
      <p>500 generated employees. Open the AI Assistant in the toolbar and ask.</p>
      <div style={{ height: 720, width: '100%' }}>
        <DataGridPremium
          apiRef={apiRef}
          rows={employees}
          columns={columns}
          aiAssistant
          onPrompt={onPrompt}
          aiAssistantSuggestions={[
            { value: 'people in Germany or France earning over 100k, highest paid first' },
            { value: 'only remote ones' },
            { value: 'average salary by department' },
          ]}
          checkboxSelection
          slots={{ aiAssistantPanel: GridAiAssistantPanel }}
          showToolbar
        />
      </div>
    </main>
  );
}
