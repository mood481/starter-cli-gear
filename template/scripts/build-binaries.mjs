#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const cliName = '__CLI_NAME__';
const goModule = '__GO_MODULE__';
const targets = [
  ['linux', 'amd64'],
  ['linux', 'arm64'],
  ['darwin', 'amd64'],
  ['darwin', 'arm64'],
];

function readVersion() {
  const manifest = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  if (typeof manifest.version !== 'string' || manifest.version.trim() === '') {
    throw new Error('package.json must define a non-empty version');
  }
  return manifest.version;
}

function build() {
  const version = readVersion();
  const revision = (process.env.CLI_REVISION ?? '').trim() || 'dev';
  const binaryDirectory = join(projectRoot, 'bin', 'dist');
  const ldflags = [
    `-X ${goModule}/internal/cli.version=${version}`,
    `-X ${goModule}/internal/cli.revision=${revision}`,
  ].join(' ');

  mkdirSync(binaryDirectory, {recursive: true});
  for (const [platform, arch] of targets) {
    const output = join(binaryDirectory, `${cliName}-${platform}-${arch}`);
    const result = spawnSync('go', [
      'build',
      '-mod=vendor',
      '-trimpath',
      '-ldflags', ldflags,
      '-o', output,
      './cmd/cli',
    ], {
      cwd: projectRoot,
      env: {...process.env, CGO_ENABLED: '0', GOOS: platform, GOARCH: arch},
      stdio: 'inherit',
    });
    if (result.error !== undefined) {
      throw new Error(`cannot run go build for ${platform}/${arch}: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(`go build for ${platform}/${arch} exited with status ${result.status}`);
    }
  }
}

try {
  build();
  console.log(`Built ${cliName} in bin/dist for ${targets.map(([platform, arch]) => `${platform}/${arch}`).join(', ')}`);
} catch (error) {
  console.error(`${cliName}: ${error.message}`);
  process.exitCode = 1;
}
