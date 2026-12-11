import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './capture.css';
import { Recorder } from './Recorder';
import { Recognise } from './Recognise';
import { Spike } from './Spike';

// The capture page: a tool for development and for recording the ink corpus, never part of the
// release build (see `vite.capture.config.ts`). `#spike` is the pen spike, `#recognise` the
// recognition page, anything else the corpus recorder.
function Page() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return hash === '#spike' ? <Spike /> : hash === '#recognise' ? <Recognise /> : <Recorder />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
