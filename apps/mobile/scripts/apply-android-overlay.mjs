import { cp, mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const mobileDir = join(scriptDir, '..');
const overlayDir = join(mobileDir, 'native', 'android');
const androidDir = join(mobileDir, 'android');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(androidDir))) {
  console.error('apps/mobile/android is missing. Run "cap add android" first.');
  process.exit(1);
}

const sources = [
  ['app/src/main', 'app/src/main'],
  ['app/src/test', 'app/src/test'],
];

for (const [from, to] of sources) {
  const source = join(overlayDir, from);
  if (!(await exists(source))) continue;
  const destination = join(androidDir, to);
  await mkdir(destination, { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
}

console.log('Applied Superfocus Android native overlay to apps/mobile/android.');
