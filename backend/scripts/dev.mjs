import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('./dev-backend.mjs', import.meta.url));
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const vite = fileURLToPath(new URL('../../frontend/node_modules/vite/bin/vite.js', import.meta.url));
const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url));
const processes = [
  spawn(process.execPath, [`--env-file-if-exists=${envFile}`, backend], { cwd: backendDirectory, stdio: 'inherit' }),
  spawn(process.execPath, [vite, ...process.argv.slice(2)], { cwd: frontend, stdio: 'inherit' }),
];
function stop(signal = 'SIGTERM') {
  for (const child of processes) if (child.exitCode === null && !child.killed) child.kill(signal);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(signal));
for (const child of processes) child.on('exit', code => {
  process.exitCode ||= code ?? 0;
  stop();
});
