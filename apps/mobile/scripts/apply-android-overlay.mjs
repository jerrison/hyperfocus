import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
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

const buildGradlePath = join(androidDir, 'app', 'build.gradle');
if (await exists(buildGradlePath)) {
  let gradle = await readFile(buildGradlePath, 'utf8');
  if (!gradle.includes('com.google.mlkit:text-recognition')) {
    const marker = /dependencies\s*\{/;
    if (marker.test(gradle)) {
      gradle = gradle.replace(marker, (match) => `${match}\n    implementation 'com.google.mlkit:text-recognition:16.0.1'`);
      await writeFile(buildGradlePath, gradle);
    } else {
      console.warn('Could not find a dependencies block in app/build.gradle; ML Kit text recognition was not added.');
    }
  }
}

console.log('Applied Superfocus Android native overlay to apps/mobile/android.');
