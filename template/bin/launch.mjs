#!/usr/bin/env node
import {spawn} from 'node:child_process';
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

// runBinary starts the native binary with inherited streams and forwards
// direct SIGINT/SIGTERM received by this launcher to the live child. It
// resolves exactly once — on spawn error or on close — with the child's
// exit code or terminating signal, and removes its signal handlers before
// resolving so no handler outlives the child or finalizes twice.
function runBinary(binaryPath, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(binaryPath, args, {stdio: 'inherit'});
    } catch (error) {
      resolve({error});
      return;
    }

    let settled = false;
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      resolve(result);
    };
    const forward = (signal) => {
      if (settled || child.exitCode !== null || child.signalCode !== null) {
        return;
      }
      try {
        child.kill(signal);
      } catch {
        // The child exited between the check and the kill; its close event
        // settles this promise, so there is nothing else to do.
      }
    };
    const onSigint = () => forward('SIGINT');
    const onSigterm = () => forward('SIGTERM');

    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);

    child.once('error', (error) => finish({error}));
    child.once('close', (code, signal) => finish({code, signal}));
  });
}

async function main() {
  let binaryPath;
  try {
    binaryPath = resolveBinary(process.platform, process.arch);
    ensureExecutable(binaryPath);
  } catch (error) {
    console.error(`${cliName}: ${error.message}`);
    return 1;
  }

  const result = await runBinary(binaryPath, process.argv.slice(2));
  if (result.error !== undefined) {
    console.error(`${cliName}: cannot run ${binaryPath}: ${result.error.message}`);
    return 1;
  }
  if (result.signal !== null && result.signal !== undefined) {
    // Preserve actual signal termination by re-raising the child's signal
    // in this process (the runBinary handlers have already been removed).
    // Node starts with SIGPIPE ignored, and special-cases some other
    // signals, so a bare re-raise can leave this process alive to fall
    // through to exit 1. Registering and then removing a listener restores
    // the default disposition, so the re-raise terminates this process the
    // same way as the child. The return is only a fallback for a
    // disposition that does not terminate the process.
    const signal = result.signal;
    try {
      process.removeAllListeners(signal);
      process.on(signal, () => {});
      process.removeAllListeners(signal);
    } catch {
      // SIGKILL and SIGSTOP cannot be listened to; they act by default.
    }
    process.kill(process.pid, signal);
    return 1;
  }
  return result.code ?? 1;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && realpathSync(invokedPath) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`${cliName}: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
