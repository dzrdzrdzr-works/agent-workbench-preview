import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App.tsx';
import './base.css';
import './studio.css';
import './canvas.css';
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
async function boot() {
  const key = new URLSearchParams(location.hash.slice(1)).get('open');
  if (key) {
    history.replaceState(null, '', location.pathname + location.search);
    await fetch('/api/unlock', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
  }
  createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}
void boot();
