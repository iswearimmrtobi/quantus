// The web dev mode: the engine server `quantus-web` (desktop/src-tauri/src/web.rs) and Vite, so
// the app runs in any browser at http://localhost:5173. Arguments go to Vite: `npm run web --
// --host` serves it on the LAN as well. Ctrl-C stops both.
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cargo = ['-p', 'quantus-desktop', '--features', 'web', '--bin', 'quantus-web'];

// Built first, so the page does not ask for its settings before the engine is there.
const build = spawnSync('cargo', ['build', ...cargo], { cwd: desktop, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const children = [
  spawn('cargo', ['run', '-q', ...cargo], { cwd: desktop, stdio: 'inherit' }),
  spawn(process.execPath, [resolve(desktop, 'node_modules/vite/bin/vite.js'), ...process.argv.slice(2)], {
    cwd: desktop,
    stdio: 'inherit',
  }),
];

let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
// One of them ending (a port in use, say) ends the other.
for (const child of children) child.on('exit', (code) => stop(code ?? 0));
