#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import {accessSync, chmodSync, constants, existsSync, realpathSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const cliName = '__CLI_NAME__';
const targets = [
  ['linux', 'amd64'],
  ['linux', 'arm64'],
  ['darwin', 'amd64'],
  ['darwin', 'arm64'],
];

// resolveBinary returns the packaged native binary for a Node platform and
// architecture. It never falls back to a different target.
export function resolveBinary(platform, arch, binaryDirectory = join(dirname(fileURLToPath(import.meta.url)), 'dist')) {
  const targetArch = arch === 'x64' ? 'amd64' : arch;
  if (!targets.some(([targetPlatform, target]) => targetPlatform === platform && target === targetArch)) {
    throw new Error(
      `unsupported platform ${platform}/${targetArch}; ` +
      `supported targets are ${targets.map(([targetPlatform, target]) => `${targetPlatform}/${target}`).join(', ')}`,
    );
  }
  return join(binaryDirectory, `${cliName}-${platform}-${targetArch}`);
}

function ensureExecutable(binaryPath) {
  if (!existsSync(binaryPath)) {
    throw new Error(`missing binary ${binaryPath}; run "build:binaries" with npm or pnpm`);
  }
  try {
    accessSync(binaryPath, constants.X_OK);
  } catch {
    chmodSync(binaryPath, 0o755);
  }
}

function main() {
  let binaryPath;
  try {
    binaryPath = resolveBinary(process.platform, process.arch);
    ensureExecutable(binaryPath);
  } catch (error) {
    console.error(`${cliName}: ${error.message}`);
    return 1;
  }

  const result = spawnSync(binaryPath, process.argv.slice(2), {stdio: 'inherit'});
  if (result.error !== undefined) {
    console.error(`${cliName}: cannot run ${binaryPath}: ${result.error.message}`);
    return 1;
  }
  if (result.signal !== null) {
    process.kill(process.pid, result.signal);
    return 1;
  }
  return result.status ?? 1;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && realpathSync(invokedPath) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
