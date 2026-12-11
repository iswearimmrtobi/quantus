import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react';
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

/**
 * An error shown on the page instead of a blank one: a tablet has no console at hand. Errors outside
 * React's rendering (a timer, an event handler) are shown too, under the page.
 */
class Crash extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: describe(error) };
  }
  render() {
    return this.state.error ? <pre className="rec-crash">The page failed:{'\n'}{this.state.error}</pre> : this.props.children;
  }
}

const describe = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : String(error));

function showError(error: unknown) {
  const box = document.getElementById('capture-errors') ?? document.body.appendChild(Object.assign(document.createElement('pre'), { id: 'capture-errors', className: 'rec-crash' }));
  box.textContent += `${describe(error)}\n\n`;
}
window.addEventListener('error', (event) => showError(event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => showError(event.reason));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Crash>
      <Page />
    </Crash>
  </StrictMode>,
);
