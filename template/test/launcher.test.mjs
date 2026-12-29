import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

import {resolveBinary} from '../bin/launch.mjs';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
const [cliName] = Object.keys(manifest.bin);

const hostArch = process.arch === 'x64' ? 'amd64' : process.arch;
const hostSupported = (process.platform === 'linux' || process.platform === 'darwin') &&
  (hostArch === 'amd64' || hostArch === 'arm64');
const hostSkip = hostSupported ? false : `launcher signal tests need a supported host, got ${process.platform}/${hostArch}`;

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

// The fake child is a controlled stand-in for the compiled binary: it
// installs its signal handlers before publishing readiness through a file
// handshake, so a signal sent after readiness is always handled. It records
// every signal it receives, and depending on FAKE_CHILD_MODE either
// cooperates by exiting 1 after cleanup output, terminates itself with the
// received signal, terminates itself with SIGPIPE (as a native binary
// writing to a closed pipe would), or exits 7 immediately. It is generated
// in a temporary directory and is never part of the distributed package.
const fakeChildSource = [
  "import {appendFileSync, writeFileSync} from 'node:fs';",
  '',
  "const mode = process.env.FAKE_CHILD_MODE ?? '';",
  'const handler = (signal) => {',
  "  appendFileSync(process.env.FAKE_CHILD_MARKER, `${signal}\\n`);",
  '  process.stdout.write(`cleaned:${signal}\\n`);',
  "  if (mode === 'signal') {",
  '    process.removeAllListeners(signal);',
  '    process.kill(process.pid, signal);',
  '    return;',
  '  }',
  "  if (mode === 'sigpipe') {",
  "    process.on('SIGPIPE', () => {});",
  "    process.removeAllListeners('SIGPIPE');",
  "    process.kill(process.pid, 'SIGPIPE');",
  '    return;',
  '  }',
  '  process.exit(1);',
  '};',
  "process.on('SIGINT', handler);",
  "process.on('SIGTERM', handler);",
  "if (mode === 'exit7') {",
  '  process.exit(7);',
  '}',
  'writeFileSync(process.env.FAKE_CHILD_PID, `${process.pid}\\n`);',
  "writeFileSync(process.env.FAKE_CHILD_READY, 'ready\\n');",
  'setInterval(() => {}, 1000);',
  '',
].join('\n');

async function setupFakeLauncher(t, {mode = 'cooperative', binary = 'script'} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'starter-launcher-test-'));
  const readyPath = join(root, 'ready');
  const markerPath = join(root, 'signals');
  const pidPath = join(root, 'child.pid');
  t.after(async () => {
    // Killing the recorded child pid first avoids orphaning the fake child
    // if a wait timed out and the launcher had to be killed.
    try {
      const pid = Number.parseInt(await readFile(pidPath, 'utf8'), 10);
      if (Number.isInteger(pid) && pid > 0) {
        process.kill(pid, 'SIGKILL');
      }
    } catch {
      // The child already exited or never started.
    }
    await rm(root, {recursive: true, force: true});
  });

  const binDirectory = join(root, 'bin');
  const distDirectory = join(binDirectory, 'dist');
  await mkdir(distDirectory, {recursive: true});
  const launchPath = join(binDirectory, 'launch.mjs');
  await copyFile(join(projectRoot, 'bin', 'launch.mjs'), launchPath);

  const binaryPath = join(distDirectory, `${cliName}-${process.platform}-${hostArch}`);
  if (binary === 'directory') {
    await mkdir(binaryPath);
  } else {
    const childScript = join(root, 'fake-child.mjs');
    await writeFile(childScript, fakeChildSource, 'utf8');
    await writeFile(binaryPath, `#!/bin/sh\nexec "${process.execPath}" "${childScript}"\n`, 'utf8');
    await chmod(binaryPath, 0o755);
  }

  const env = {
    ...process.env,
    FAKE_CHILD_MODE: mode,
    FAKE_CHILD_READY: readyPath,
    FAKE_CHILD_MARKER: markerPath,
    FAKE_CHILD_PID: pidPath,
  };
  return {launchPath, env, readyPath, markerPath};
}

function startLauncher(launchPath, env) {
  const child = spawn(process.execPath, [launchPath], {env, stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  return {child, stdout: () => stdout, stderr: () => stderr};
}

async function waitForFile(path, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  throw new Error(`timed out waiting for ${path}`);
}

function waitForClose(child, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('timed out waiting for the launcher to exit'));
    }, timeoutMs);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({code, signal});
    });
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`launcher forwards direct ${signal} and preserves cooperative exit 1`, {skip: hostSkip}, async (t) => {
    const {launchPath, env, readyPath, markerPath} = await setupFakeLauncher(t);
    const launcher = startLauncher(launchPath, env);

    await waitForFile(readyPath);
    launcher.child.kill(signal);
    const result = await waitForClose(launcher.child);

    assert.deepEqual(result, {code: 1, signal: null}, 'cooperative cancellation must exit 1, not by signal');
    assert.equal(await readFile(markerPath, 'utf8'), `${signal}\n`, 'the child must receive the forwarded signal');
    assert.match(launcher.stdout(), new RegExp(`cleaned:${signal}`));
    assert.equal(launcher.stderr(), '');
  });
}

test('launcher preserves actual signal termination of the child', {skip: hostSkip}, async (t) => {
  const {launchPath, env, readyPath, markerPath} = await setupFakeLauncher(t, {mode: 'signal'});
  const launcher = startLauncher(launchPath, env);

  await waitForFile(readyPath);
  launcher.child.kill('SIGTERM');
  const result = await waitForClose(launcher.child);

  assert.equal(await readFile(markerPath, 'utf8'), 'SIGTERM\n', 'the child must receive the forwarded signal');
  assert.deepEqual(result, {code: null, signal: 'SIGTERM'}, 'the launcher must terminate with the child signal');
});

test('launcher preserves SIGPIPE termination of the child', {skip: hostSkip}, async (t) => {
  const {launchPath, env, readyPath, markerPath} = await setupFakeLauncher(t, {mode: 'sigpipe'});
  const launcher = startLauncher(launchPath, env);

  await waitForFile(readyPath);
  launcher.child.kill('SIGTERM');
  const result = await waitForClose(launcher.child);

  assert.equal(await readFile(markerPath, 'utf8'), 'SIGTERM\n', 'the child must receive the forwarded signal');
  assert.deepEqual(result, {code: null, signal: 'SIGPIPE'}, 'the launcher must terminate with SIGPIPE, not exit 1');
});

test('launcher preserves a normal child exit status', {skip: hostSkip}, async (t) => {
  const {launchPath, env} = await setupFakeLauncher(t, {mode: 'exit7'});
  const launcher = startLauncher(launchPath, env);

  const result = await waitForClose(launcher.child);

  assert.deepEqual(result, {code: 7, signal: null});
});

test('launcher reports a spawn error without hanging', {skip: hostSkip}, async (t) => {
  const {launchPath, env} = await setupFakeLauncher(t, {binary: 'directory'});
  const launcher = startLauncher(launchPath, env);

  const result = await waitForClose(launcher.child);

  assert.deepEqual(result, {code: 1, signal: null});
  assert.match(launcher.stderr(), /cannot run/);
  assert.equal(launcher.stdout(), '');
});
