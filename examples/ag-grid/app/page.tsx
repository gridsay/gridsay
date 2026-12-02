'use client';

import dynamic from 'next/dynamic';

// The grid and the panel read the browser (theme, media queries), so they render on the client only.
const App = dynamic(() => import('../src/app').then((module) => module.App), { ssr: false });

export default function Page() {
  return <App />;
}
