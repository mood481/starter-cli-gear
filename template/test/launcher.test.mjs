import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

import {resolveBinary} from '../bin/launch.mjs';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
const [cliName] = Object.keys(manifest.bin);

test('launcher resolves every packaged target', () => {
  const cases = [
    ['linux', 'amd64', 'linux-amd64'],
    ['linux', 'x64', 'linux-amd64'],
    ['linux', 'arm64', 'linux-arm64'],
    ['darwin', 'amd64', 'darwin-amd64'],
    ['darwin', 'x64', 'darwin-amd64'],
    ['darwin', 'arm64', 'darwin-arm64'],
  ];
  for (const [platform, arch, suffix] of cases) {
    assert.equal(
      resolveBinary(platform, arch),
      join(projectRoot, 'bin', 'dist', `${cliName}-${suffix}`),
      `unexpected binary for ${platform}/${arch}`,
    );
  }
});

test('launcher rejects unsupported platforms and architectures', () => {
  assert.throws(
    () => resolveBinary('win32', 'x64'),
    /unsupported platform win32\/amd64; supported targets are linux\/amd64, linux\/arm64, darwin\/amd64, darwin\/arm64/,
  );
  assert.throws(() => resolveBinary('linux', 'ia32'), /unsupported platform linux\/ia32/);
});
