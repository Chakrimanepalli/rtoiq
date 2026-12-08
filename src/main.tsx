import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { inject } from '@vercel/analytics';

// Vercel Web Analytics: cookieless page-view counts. Loads same-origin
// /_vercel/insights/script.js, so the existing CSP needs no change.
// Collects nothing until Web Analytics is enabled for the Vercel project.
inject();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
