import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const directory = process.env.FCA_CATALOG_DIRECTORY || fileURLToPath(new URL('../db/', import.meta.url));
const releaseRoot = 'https://github.com/FearSmoker/FCa32/releases/download/';

async function fileStatus(path, asset) {
  const info = await stat(path).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return 'missing';
  if (!info.isFile()) throw new Error(`${path} is not a regular file.`);
  if (info.size !== asset.bytes) return 'different';

  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex') === asset.sha256 ? 'verified' : 'different';
}

async function download(path, asset, release) {
  const url = new URL(`${encodeURIComponent(release)}/${encodeURIComponent(asset.name)}`, releaseRoot);
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${asset.name} from ${release} (HTTP ${response.status}).`);
  }
  await pipeline(response.body, createWriteStream(path, { flags: 'wx' }));
  if (await fileStatus(path, asset) !== 'verified') {
    throw new Error(`The downloaded ${asset.name} did not match the catalog checksum and size.`);
  }
}

async function main(args) {
  const replace = args.length === 1 && args[0] === '--replace';
  if (args.length && !replace) throw new Error('Usage: npm run data:fetch [-- --replace]');

  const { release, files } = JSON.parse(await readFile(join(directory, 'catalog-release.json'), 'utf8'));
  if (!/^[A-Za-z0-9._-]+$/.test(release) || !Array.isArray(files) || !files.length || files.some(asset =>
    !/^[-A-Za-z0-9_]+\.sqlite$/.test(asset.name) || !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 ||
    !/^[0-9a-f]{64}$/.test(asset.sha256))) {
    throw new Error('Invalid FCa32 catalog release manifest.');
  }
  const pending = [];
  for (const asset of files) {
    const status = await fileStatus(join(directory, asset.name), asset);
    if (status === 'verified') continue;
    if (status === 'different' && !replace) {
      throw new Error(`${asset.name} differs from ${release}. Back up local changes before using --replace.`);
    }
    pending.push(asset);
  }

  if (pending.length) {
    const staging = await mkdtemp(join(directory, '.catalog-download-'));
    try {
      for (const asset of pending) {
        console.log(`Downloading ${asset.name} from ${release}…`);
        await download(join(staging, asset.name), asset, release);
      }
      const install = replace ? rename : link;
      for (const asset of pending) {
        await install(join(staging, asset.name), join(directory, asset.name));
      }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  console.log(`Verified ${files.length} FCa32 catalogs from ${release}.`);
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
