import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createApp } from '../src/app.mjs';
import { devPorts } from '../config/dev-ports.ts';

const host = '127.0.0.1';
const { backend, frontend, redis: redisPort } = devPorts;
const redisPassword = randomBytes(32).toString('hex');

function redisBacklog() {
  try {
    const limit = Number(process.platform === 'linux'
      ? readFileSync('/proc/sys/net/core/somaxconn', 'utf8')
      : execFileSync('sysctl', ['-n', 'kern.ipc.somaxconn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    if (Number.isSafeInteger(limit) && limit > 0) return Math.min(511, limit);
  } catch {
    // Use the conventional backlog when the platform does not report its limit.
  }
  return 128;
}

const redis = spawn('redis-server', ['-'], {
  detached: process.platform !== 'win32',
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { PATH: process.env.PATH },
});

const redisLog = createInterface({ input: redis.stdout });
const redisTimeout = setTimeout(() => fail(`Redis did not start on ${host}:${redisPort} within 5 seconds.`), 5_000);
let api;
let stopping = false;

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  clearTimeout(redisTimeout);
  api?.close();
  if (redis.pid && redis.exitCode === null && redis.signalCode === null) redis.kill('SIGTERM');
}

function fail(message) {
  if (stopping) return;
  console.error(message);
  stop(1);
}

function startApi() {
  try {
    const origins = [
      `http://localhost:${frontend}`, `http://${host}:${frontend}`,
      ...(process.env.FCA_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean),
    ];
    const redisUrl = `redis://:${redisPassword}@${host}:${redisPort}`;
    api = createApp({ origins, recapOptions: { redisUrl, logConnections: true } });
    api.once('error', error => fail(error.code === 'EADDRINUSE'
      ? `Backend port ${backend} is already in use. Stop the service on that port and try again.`
      : `Backend could not listen: ${error.message}`));
    api.listen(backend, host, () => {
      console.log(`Backend ready at http://${host}:${backend} (SQLite archives and game database open).`);
      if (!process.env.FCA_MONGODB_URI) console.log('MongoDB Atlas URI is unset. Cup recaps use SQLite and Redis.');
    });
  } catch (error) {
    fail(`Backend startup failed: ${error.message}`);
  }
}

redisLog.on('line', line => {
  if (line.includes(' # ') && !stopping) console.log(line);
  if (stopping || api || !line.includes('Ready to accept connections')) return;
  clearTimeout(redisTimeout);
  console.log(`Redis ready at ${host}:${redisPort}.`);
  startApi();
});
redis.once('error', error => fail(error.code === 'ENOENT'
  ? 'redis-server was not found. Install it with `brew install redis`, then rerun npm run dev in backend/.'
  : `Redis could not start: ${error.message}`));
redis.once('close', () => fail(api
  ? 'Local Redis exited unexpectedly. Restart the backend to bring it back up.'
  : `Redis could not start on ${host}:${redisPort}. Check the Redis logs above for details.`));
redis.stdin.on('error', error => {
  if (error.code !== 'EPIPE') fail('Could not configure local Redis.');
});
// Redis reads the password over stdin so it stays out of its arguments and config files.
redis.stdin.end(`bind ${host}
port ${redisPort}
tcp-backlog ${redisBacklog()}
protected-mode yes
save ""
appendonly no
daemonize no
loglevel notice
requirepass ${redisPassword}
`);

process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
