import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './capture.css';
import { Spike } from './Spike';

// The capture page: a tool for development and for recording the ink corpus, never part of the
// release build (see `vite.capture.config.ts`).
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Spike />
  </StrictMode>,
);
