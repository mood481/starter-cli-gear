#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const versionPattern = /^\d+\.\d+\.\d+$/;

function fail(message) {
  console.error(`release tag: ${message}`);
  process.exitCode = 1;
}

function check() {
  const tag = (process.argv[2] ?? process.env.GITHUB_REF_NAME ?? '').trim();
  if (tag === '') {
    fail('a tag is required as the first argument or in GITHUB_REF_NAME');
    return;
  }

  if (!tag.startsWith('v')) {
    fail('tag must start with v');
    return;
  }

  const tagVersion = tag.slice(1);
  if (!versionPattern.test(tagVersion)) {
    fail(`tag version must be X.Y.Z, got ${tagVersion}`);
    return;
  }

  const manifest = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  if (manifest.version !== tagVersion) {
    fail(`tag ${tag} does not match package.json version ${manifest.version}`);
    return;
  }

  console.log(`release tag ${tag} matches ${manifest.name} ${manifest.version}`);
}

try {
  check();
} catch (error) {
  fail(error.message);
}
