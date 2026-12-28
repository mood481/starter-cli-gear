import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {after, before, test} from 'node:test';
import {parse as parseYaml} from 'yaml';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDirectory, '..');
const rendererCli = resolve(repoRoot, 'node_modules/@mood481/starter-renderer/dist/cli.js');

let workRoot;
let packedStarterRoot;
let goSequence = 0;

before(async () => {
  // tmp/ is git-ignored, so create it here: validation must work from a
  // clean checkout where it does not exist yet.
  const tmpRoot = join(repoRoot, 'tmp');
  await mkdir(tmpRoot, {recursive: true});
  workRoot = await mkdtemp(join(tmpRoot, 'starter-render-test-'));
  const packOutput = join(workRoot, 'pack');
  // Invoke the installed local binary directly. The `pnpm exec` wrapper
  // runs a lockfile policy check that can contact the npm registry, which
  // would make this local validation evidence non-local.
  run(join(repoRoot, 'node_modules', '.bin', 'starter-publish'), ['pack', '--output', packOutput]);

  const archives = (await readdir(packOutput)).filter((entry) => entry.endsWith('.tgz'));
  assert.equal(archives.length, 1, 'starter-publish pack must create exactly one tarball');

  const extractRoot = join(workRoot, 'extracted');
  await mkdir(extractRoot, {recursive: true});
  run('tar', ['-xzf', join(packOutput, archives[0]), '-C', extractRoot]);
  packedStarterRoot = join(extractRoot, 'package');
});

after(async () => {
  if (workRoot !== undefined) {
    await rm(workRoot, {recursive: true, force: true});
  }
});

test('standalone render from the checkout builds, tests and vets offline', async () => {
  const output = join(workRoot, 'standalone-checkout');
  renderStarter({
    starterRoot: repoRoot,
    mode: 'standalone',
    output,
    placeholders: standalonePlaceholders('checkout'),
  });

  await assertRenderedGoModule(output, {
    goModule: 'example.com/checkout/cli',
    cliName: 'checkout-cli',
    projectName: 'checkout Project',
  });
  await assertNoProjectJSON(output);
  await assertStandaloneReleaseFiles(output);
  await assertEditorConfig(output, true);
});

test('rendered CLI package builds four offline binaries and packs without a registry', async (t) => {
  const output = join(workRoot, 'cli-package');
  const placeholders = standalonePlaceholders('package');
  renderStarter({
    starterRoot: repoRoot,
    mode: 'standalone',
    output,
    placeholders,
  });

  const cliName = placeholders.CLI_NAME;
  const manifest = JSON.parse(await readFile(join(output, 'package.json'), 'utf8'));
  assert.equal(manifest.name, placeholders.CLI_PACKAGE_NAME);
  assert.notEqual(manifest.name, '@mood481/starter-cli-go');
  assert.equal(manifest.private, false, 'the CLI package must be publishable by the release workflow');
  assert.equal(manifest.bin[cliName], 'bin/launch.mjs');
  assert.deepEqual(manifest.files, ['bin/']);
  assert.equal(manifest.scripts.postinstall, undefined, 'the CLI package must not download binaries');

  const env = {...createGoEnvironment('package'), CLI_REVISION: 'test-revision'};
  run('npm', ['run', 'build:binaries'], {cwd: output, env});
  await assertEmptyModuleCache(env);

  const targets = [
    ['linux', 'amd64'],
    ['linux', 'arm64'],
    ['darwin', 'amd64'],
    ['darwin', 'arm64'],
  ];
  for (const [platform, arch] of targets) {
    const binary = join(output, 'bin', 'dist', `${cliName}-${platform}-${arch}`);
    const binaryStat = await stat(binary);
    assert.ok((binaryStat.mode & 0o111) !== 0, `${platform}/${arch} binary must be executable`);
    const content = await readFile(binary);
    assert.ok(content.includes(Buffer.from(manifest.version)), `${platform}/${arch} binary must embed the package version`);
    assert.ok(content.includes(Buffer.from('test-revision')), `${platform}/${arch} binary must embed the revision`);
  }

  run('npm', ['test'], {cwd: output, env});

  const hostArch = process.arch === 'x64' ? 'amd64' : process.arch;
  const hostSupported = (process.platform === 'linux' || process.platform === 'darwin') &&
    (hostArch === 'amd64' || hostArch === 'arm64');
  if (!hostSupported) {
    t.diagnostic(`launcher smoke test skipped on unsupported host ${process.platform}/${hostArch}`);
    return;
  }

  const launch = join(output, 'bin', 'launch.mjs');
  const help = run(launch, ['--help'], {cwd: output, env});
  assert.match(help.stdout, new RegExp(`Usage:\\s+${escapeRegExp(cliName)}`));
  assert.equal(help.stderr, '');

  for (const args of [['--version'], ['version']]) {
    const version = run(launch, args, {cwd: output, env});
    assert.equal(version.stdout, `${cliName} version ${manifest.version} (test-revision)\n`);
    assert.equal(version.stderr, '');
  }

  const example = run(launch, ['example', '--json'], {cwd: output, env});
  assert.equal(example.stdout, '{"message":"hello"}\n');
  assert.equal(example.stderr, '');

  const usage = spawnSync(launch, ['example', '--unknown'], {cwd: output, env, encoding: 'utf8'});
  if (usage.error) {
    throw usage.error;
  }
  assert.equal(usage.status, 2, 'the launcher must preserve the CLI exit status');
  assert.equal(usage.stdout, '');
  assert.notEqual(usage.stderr, '');

  await mkdir(join(output, 'dist'), {recursive: true});
  run('npm', ['pack', '--offline', '--pack-destination', 'dist'], {cwd: output, env: {...env, npm_config_offline: 'true'}});
  const archives = (await readdir(join(output, 'dist'))).filter((entry) => entry.endsWith('.tgz'));
  assert.equal(archives.length, 1, 'npm pack must create exactly one CLI tarball in dist');
  assert.deepEqual(
    (await readdir(output)).filter((entry) => entry.endsWith('.tgz')),
    [],
    'npm pack must not leave a tarball in the project root',
  );
  const archivePath = join(output, 'dist', archives[0]);
  const expected = [
    'package/README.md',
    'package/package.json',
    'package/bin/launch.mjs',
    ...targets.map(([platform, arch]) => `package/bin/dist/${cliName}-${platform}-${arch}`),
  ].sort();
  const listing = run('tar', ['-tzf', archivePath]).stdout.trim().split('\n').sort();
  assert.deepEqual(listing, expected, 'the CLI tarball must contain only the launcher and native binaries');
  assert.ok(
    !listing.some((entry) => entry.includes('go.mod') || entry.includes('/scripts/') || entry.includes('/test/')),
    'the CLI tarball must exclude Go sources and build inputs',
  );

  const extractRoot = join(workRoot, 'cli-package-extracted');
  await mkdir(extractRoot, {recursive: true});
  run('tar', ['-xzf', archivePath, '-C', extractRoot]);
  for (const entry of listing.filter((path) => path.startsWith('package/bin/'))) {
    const extracted = join(extractRoot, entry);
    const extractedStat = await stat(extracted);
    assert.ok((extractedStat.mode & 0o111) !== 0, `${entry} must stay executable in the tarball`);
  }

  const packagedLaunch = join(extractRoot, 'package', 'bin', 'launch.mjs');
  const packagedVersion = run(packagedLaunch, ['version'], {cwd: join(extractRoot, 'package'), env});
  assert.equal(packagedVersion.stdout, `${cliName} version ${manifest.version} (test-revision)\n`);
  assert.equal(packagedVersion.stderr, '');
});

test('the packed tarball contains the Go source and overlay inputs', async () => {
  for (const path of [
    'starter.yaml',
    'template/go.mod',
    'template/go.sum',
    'template/cmd/cli/main.go',
    'template/internal/cli/completion.go',
    'template/internal/cli/example.go',
    'template/internal/cli/root.go',
    'template/internal/cli/root_test.go',
    'template/internal/cli/version.go',
    'template/package.json',
    'template/bin/launch.mjs',
    'template/scripts/build-binaries.mjs',
    'template/scripts/check-release-tag.mjs',
    'template/test/launcher.test.mjs',
    'template/vendor/modules.txt',
    'modes/module/overlay/project.json',
    'modes/module/overlay/README.md',
    'modes/module/overlay/.github/workflows/npm-release.yml',
    'modes/module/overlay/.gitignore',
    'modes/standalone/overlay/.editorconfig',
    'modes/standalone/overlay/.github/workflows/npm-release.yml',
    'modes/standalone/overlay/README.md',
    'modes/standalone/overlay/scripts/check-release-tag.mjs',
    'modes/standalone/overlay/.gitignore',
  ]) {
    assert.ok(await exists(join(packedStarterRoot, path)), `packed starter is missing ${path}`);
  }

  for (const path of [
    'template/.editorconfig',
    'modes/module/overlay/.editorconfig',
  ]) {
    assert.equal(await exists(join(packedStarterRoot, path)), false, `packed starter must not contain ${path}`);
  }
});

test('standalone render from the packed tarball builds, tests and vets offline', async () => {
  const output = join(workRoot, 'standalone-packed');
  renderStarter({
    starterRoot: packedStarterRoot,
    mode: 'standalone',
    output,
    placeholders: standalonePlaceholders('packed'),
  });

  await assertRenderedGoModule(output, {
    goModule: 'example.com/packed/cli',
    cliName: 'packed-cli',
    projectName: 'packed Project',
  });
  await assertNoProjectJSON(output);
  await assertStandaloneReleaseFiles(output);
  await assertEditorConfig(output, true);
});

test('module render from a request file keeps the explicit path when the slug differs', async () => {
  const hostRoot = join(workRoot, 'request-host');
  await mkdir(hostRoot, {recursive: true});
  const markerPath = join(hostRoot, 'host-marker.txt');
  await writeFile(markerPath, 'host content\n', 'utf8');

  const requestPath = join(workRoot, 'render.module.request.yaml');
  await writeFile(requestPath, [
    'mode: module',
    '',
    'paths:',
    `  root: ${JSON.stringify(hostRoot)}`,
    '  target: apps/example',
    '',
    'placeholders:',
    '  PROJECT_NAME: Request Module',
    '  PROJECT_SLUG: request-slug',
    '  PROJECT_DESCRIPTION: Request module description.',
    '  GO_MODULE: example.com/request-module/cli',
    '  CLI_NAME: request-module',
    '  CLI_PACKAGE_NAME: "@example/request-module-cli"',
    '  MODULE_PATH: apps/example',
    '',
  ].join('\n'), 'utf8');

  run(process.execPath, [rendererCli, '--starter', packedStarterRoot, '--input', requestPath]);

  assert.equal(await readFile(markerPath, 'utf8'), 'host content\n', 'render changed a host root file');
  assert.deepEqual((await readdir(hostRoot)).sort(), ['apps', 'host-marker.txt']);
  const moduleRoot = join(hostRoot, 'apps', 'example');
  const workflow = parseYaml(await readFile(join(moduleRoot, '.github', 'workflows', 'npm-release.yml'), 'utf8'));
  assert.equal(
    workflow.env.MODULE_PATH,
    'apps/example',
    'the workflow must use MODULE_PATH even when it differs from PROJECT_SLUG',
  );
  assert.notEqual(workflow.env.MODULE_PATH, 'apps/request-slug');
  await assertEditorConfig(moduleRoot, false);
});

test('module render rejects a missing MODULE_PATH while standalone renders without it', async () => {
  const moduleRoot = join(workRoot, 'missing-module');
  await mkdir(moduleRoot, {recursive: true});
  const args = [
    rendererCli,
    '--starter', packedStarterRoot,
    '--mode', 'module',
    '--output', moduleRoot,
    '--target', 'apps/example',
  ];
  for (const [key, value] of Object.entries(standalonePlaceholders('missing'))) {
    args.push('--set', `${key}=${value}`);
  }
  const result = spawnSync(process.execPath, args, {cwd: repoRoot, encoding: 'utf8'});
  assert.notEqual(result.status, 0, 'a module render without MODULE_PATH must fail');
  assert.match(result.stderr, /Missing required placeholder: MODULE_PATH/);
  assert.equal(await exists(join(moduleRoot, 'apps', 'example')), false);

  const standaloneRoot = join(workRoot, 'missing-standalone');
  renderStarter({
    starterRoot: packedStarterRoot,
    mode: 'standalone',
    output: standaloneRoot,
    placeholders: standalonePlaceholders('missing-standalone'),
  });
  await assertEditorConfig(standaloneRoot, true);
});

test('module render from the packed tarball provides offline Nx targets without touching the host root', async () => {
  const hostRoot = join(workRoot, 'nx-host');
  const hostFiles = {
    'package.json': JSON.stringify({
      name: 'fixture-nx-host',
      private: true,
      devDependencies: {nx: '23.1.1'},
    }, null, 2) + '\n',
    'pnpm-workspace.yaml': 'packages:\n  - "apps/*"\n',
    'nx.json': JSON.stringify({
      $schema: './node_modules/nx/schemas/nx-schema.json',
      analytics: false,
      neverConnectToCloud: true,
    }, null, 2) + '\n',
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  };
  await mkdir(hostRoot, {recursive: true});
  for (const [name, content] of Object.entries(hostFiles)) {
    await writeFile(join(hostRoot, name), content, 'utf8');
  }

  const goModule = 'example.com/module/cli';
  const cliName = 'module-cli';
  const projectSlug = 'module-example';
  renderStarter({
    starterRoot: packedStarterRoot,
    mode: 'module',
    output: hostRoot,
    target: 'apps/example',
    placeholders: {
      PROJECT_NAME: 'Module Project',
      PROJECT_SLUG: projectSlug,
      PROJECT_DESCRIPTION: 'Module project description.',
      GO_MODULE: goModule,
      CLI_NAME: cliName,
      CLI_PACKAGE_NAME: '@example/module-cli',
      MODULE_PATH: 'apps/example',
    },
  });

  for (const [name, content] of Object.entries(hostFiles)) {
    assert.equal(await readFile(join(hostRoot, name), 'utf8'), content, `render changed host root file ${name}`);
  }
  assert.deepEqual(
    (await readdir(hostRoot)).sort(),
    ['apps', 'nx.json', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'],
    'render created content outside the module target',
  );
  assert.deepEqual(await readdir(join(hostRoot, 'apps')), ['example']);

  const moduleRoot = join(hostRoot, 'apps', 'example');
  const goMod = await readFile(join(moduleRoot, 'go.mod'), 'utf8');
  assert.equal(goMod.split('\n')[0], `module ${goModule}`);
  await assertNoPlaceholders(moduleRoot);
  await assertEditorConfig(moduleRoot, false);

  const workflowPath = join(moduleRoot, '.github', 'workflows', 'npm-release.yml');
  assert.ok(await exists(workflowPath), 'module render must include the release workflow');
  const workflowText = await readFile(workflowPath, 'utf8');
  const workflow = parseYaml(workflowText);

  assert.equal(workflow.name, 'CLI npm release');
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push']);
  assert.deepEqual(workflow.on.push.tags, [`${projectSlug}/v*`]);
  assert.deepEqual(workflow.permissions, {contents: 'read'});
  assert.equal(
    workflow.env.MODULE_PATH,
    'apps/example',
    'the workflow must use the explicit module path rather than PROJECT_SLUG',
  );

  const steps = workflow.jobs.validate.steps;
  const stepIndex = (name) => {
    const index = steps.findIndex((step) => step.name === name);
    assert.notEqual(index, -1, `workflow is missing the "${name}" step`);
    return index;
  };

  const pnpmStep = steps[stepIndex('Set up pnpm')];
  assert.equal(
    pnpmStep.uses,
    'pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115',
    'the workflow must set up pnpm from the host package manager declaration',
  );
  assert.equal(pnpmStep.with.package_json_file, 'package.json');

  const nodeStep = steps[stepIndex('Set up Node.js')];
  assert.match(nodeStep.uses, /^actions\/setup-node@/);
  assert.equal(
    nodeStep.with['node-version'],
    24,
    'the workflow must run a Node runtime that pnpm 11 supports (Node.js >=22.13)',
  );
  assert.equal(nodeStep.with.cache, 'pnpm');
  assert.equal(nodeStep.with['cache-dependency-path'], 'pnpm-lock.yaml');

  assert.deepEqual(runCommands(steps[stepIndex('Install workspace dependencies')]), [
    'pnpm install --frozen-lockfile',
  ]);

  const nxStep = steps[stepIndex('Build, test and vet CLI through Nx')];
  assert.equal(nxStep['working-directory'], undefined, 'Nx targets must run from the workspace root');
  assert.deepEqual(runCommands(nxStep), [
    `pnpm exec nx run ${projectSlug}:build`,
    `pnpm exec nx run ${projectSlug}:test`,
    `pnpm exec nx run ${projectSlug}:vet`,
  ]);

  const packageStep = steps[stepIndex('Build, test and pack CLI package')];
  assert.equal(packageStep['working-directory'], '${{ env.MODULE_PATH }}');
  assert.deepEqual(runCommands(packageStep), [
    'pnpm test',
    'pnpm run build:binaries',
    'pnpm pack --pack-destination dist',
  ]);

  const tagStep = steps[stepIndex('Verify release tag')];
  const publishStep = steps[stepIndex('Publish package')];
  assert.equal(tagStep['working-directory'], '${{ env.MODULE_PATH }}');
  assert.deepEqual(runCommands(tagStep), ['node scripts/check-release-tag.mjs "$RELEASE_TAG"']);
  assert.equal(tagStep.if, publishStep.if);
  assert.match(tagStep.if, /^github\.event_name == 'push'/);
  assert.match(tagStep.if, /github\.ref_type == 'tag'$/);

  assert.equal(publishStep['working-directory'], '${{ env.MODULE_PATH }}');
  assert.equal(publishStep.shell, 'bash');
  assert.deepEqual(publishStep.env, {
    NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}',
    NPM_REGISTRY_URL: '${{ vars.NPM_REGISTRY_URL }}',
  });
  assert.match(publishStep.run, /pnpm publish "\$\{tarballs\[0\]\}"/);
  assert.match(publishStep.run, /tarballs=\(\.\/dist\/\*\.tgz\)/);
  assert.doesNotMatch(publishStep.run, /tarballs=\(\.\/\*\.tgz\)/);
  assert.match(publishStep.run, /--registry "\$registry"/);
  assert.match(publishStep.run, /--access public/);
  assert.match(publishStep.run, /--no-git-checks/);
  assert.match(publishStep.run, /NPM_CONFIG_USERCONFIG/);
  assert.match(publishStep.run, /if \[ -z "\$\{NPM_REGISTRY_URL:-\}" \]/);
  assert.match(publishStep.run, /if \[ -z "\$\{NODE_AUTH_TOKEN:-\}" \]/);
  assert.match(publishStep.run, /:_authToken=%s/);

  assert.ok(
    stepIndex('Install workspace dependencies') < stepIndex('Build, test and vet CLI through Nx'),
    'workspace dependencies must install before Nx validation',
  );
  assert.ok(
    stepIndex('Build, test and vet CLI through Nx') < stepIndex('Build, test and pack CLI package'),
    'Nx validation must run before package packaging',
  );
  assert.ok(
    stepIndex('Build, test and pack CLI package') < stepIndex('Verify release tag'),
    'the package must pack before the release tag is verified',
  );
  assert.ok(
    stepIndex('Verify release tag') < stepIndex('Publish package'),
    'the release tag must be verified before publication',
  );

  for (const step of steps) {
    if (step !== publishStep) {
      assert.doesNotMatch(
        JSON.stringify(step),
        /secrets\.|NPM_TOKEN|NPM_REGISTRY_URL/,
        `release credentials must stay scoped to the publish step (${step.name})`,
      );
    }
    assertNoNpmExecutable(step);
  }
  assert.doesNotMatch(
    workflowText,
    /https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i,
    'the template must not embed a registry URL',
  );
  assert.doesNotMatch(workflowText, /_authToken=[A-Za-z0-9]/, 'the template must not embed a token');

  const moduleReadme = await readFile(join(moduleRoot, 'README.md'), 'utf8');
  assert.match(moduleReadme, /\.github\/workflows\/npm-release\.yml/);
  assert.match(moduleReadme, /MODULE_PATH/);
  assert.match(moduleReadme, new RegExp(`${escapeRegExp(projectSlug)}/vX\\.Y\\.Z`));
  assert.match(moduleReadme, /NPM_REGISTRY_URL/);
  assert.match(moduleReadme, /NPM_TOKEN/);
  assert.match(moduleReadme, /@mood481\/starter-cli-go/);
  assert.match(moduleReadme, /explicit module path/);
  assert.match(moduleReadme, /apps\/example/);
  assert.match(moduleReadme, /--target apps\/example/);
  assert.match(moduleReadme, /--set MODULE_PATH=apps\/example/);
  assert.match(moduleReadme, /package\.json\.packageManager/);
  assert.match(moduleReadme, /bin\/dist\//);
  assert.match(
    moduleReadme,
    /Node\.js 24 or newer/,
    'module README must document the Node runtime the release workflow uses',
  );
  for (const targetName of ['build', 'test', 'vet']) {
    assert.match(
      moduleReadme,
      new RegExp(`pnpm exec nx run ${escapeRegExp(projectSlug)}:${targetName}`),
      `module README must document the ${targetName} Nx target`,
    );
  }
  for (const command of ['pnpm test', 'pnpm run build:binaries', 'pnpm pack --pack-destination dist']) {
    assert.match(moduleReadme, new RegExp(escapeRegExp(command)));
  }
  assert.match(moduleReadme, /\.\/dist\/<tarball-created-above>\.tgz/);
  const documentedReleaseCheck = moduleReadme.match(/^pnpm run release:check (\S+)$/m);
  assert.ok(documentedReleaseCheck, 'module README must document the release:check command');
  assert.match(
    documentedReleaseCheck[1],
    new RegExp(`^${escapeRegExp(projectSlug)}/v\\d+\\.\\d+\\.\\d+$`),
    'the documented release check must pass the tag as the script argument',
  );
  assert.doesNotMatch(moduleReadme, /(?<!\w)npm (test|run|pack|publish|install|config set)\b/);

  const cliPackage = JSON.parse(await readFile(join(moduleRoot, 'package.json'), 'utf8'));
  assert.equal(cliPackage.name, '@example/module-cli');
  assert.equal(cliPackage.private, false, 'the module CLI package must be publishable');
  assert.equal(cliPackage.bin[cliName], 'bin/launch.mjs');

  const moduleIgnore = (await readFile(join(moduleRoot, '.gitignore'), 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  for (const pattern of [cliName, 'bin/dist/', 'dist/']) {
    assert.ok(moduleIgnore.includes(pattern), `module .gitignore must ignore ${pattern}`);
  }
  for (const pattern of ['*.tgz', `bin/${cliName}-*`, '.idea/', '.vscode/*', '.DS_Store']) {
    assert.ok(!moduleIgnore.includes(pattern), `module .gitignore must not contain ${pattern}`);
  }

  const project = JSON.parse(await readFile(join(moduleRoot, 'project.json'), 'utf8'));
  assert.equal(project.name, projectSlug);
  assert.deepEqual(Object.keys(project.targets).sort(), ['build', 'test', 'vet']);
  for (const targetName of ['build', 'test', 'vet']) {
    const target = project.targets[targetName];
    assert.equal(target.executor, 'nx:run-commands', `${targetName} must use nx:run-commands`);
    assert.equal(target.options.cwd, '{projectRoot}', `${targetName} must run in the project root`);
  }
  assert.equal(project.targets.build.options.command, `go build -o ${cliName} ./cmd/cli`);
  assert.equal(project.targets.test.options.command, 'go test ./...');
  assert.equal(project.targets.vet.options.command, 'go vet ./...');

  const env = createGoEnvironment('module-packed');
  for (const targetName of ['build', 'test', 'vet']) {
    run('sh', ['-c', project.targets[targetName].options.command], {cwd: moduleRoot, env});
  }
  run('npm', ['test'], {cwd: moduleRoot, env});
  run('npm', ['run', 'build:binaries'], {cwd: moduleRoot, env: {...env, CLI_REVISION: 'test-revision'}});
  run('pnpm', ['pack', '--pack-destination', 'dist'], {cwd: moduleRoot, env});
  const moduleTarballs = (await readdir(join(moduleRoot, 'dist'))).filter((entry) => entry.endsWith('.tgz'));
  assert.equal(moduleTarballs.length, 1, 'pnpm pack must create exactly one tarball in dist');
  assert.deepEqual(
    (await readdir(moduleRoot)).filter((entry) => entry.endsWith('.tgz')),
    [],
    'module packaging must not leave a tarball in the module root',
  );
  const moduleListing = run('tar', ['-tzf', join(moduleRoot, 'dist', moduleTarballs[0])])
    .stdout.trim().split('\n').sort();
  assert.deepEqual(
    moduleListing,
    [
      'package/README.md',
      'package/package.json',
      'package/bin/launch.mjs',
      ...['linux', 'darwin'].flatMap((platform) => ['amd64', 'arm64'].map(
        (arch) => `package/bin/dist/${cliName}-${platform}-${arch}`,
      )),
    ].sort(),
    'the module tarball must contain only the launcher and native binaries',
  );

  const moduleLaunch = join(moduleRoot, 'bin', 'launch.mjs');
  const moduleVersion = run(process.execPath, [moduleLaunch, 'version'], {cwd: moduleRoot, env});
  assert.equal(moduleVersion.stdout, `${cliName} version ${cliPackage.version} (test-revision)\n`);
  assert.equal(moduleVersion.stderr, '');

  const documentedTag = documentedReleaseCheck[1];
  const releaseCheckCommand = (tag) => documentedReleaseCheck[0].replace(documentedTag, tag);

  const matchingRelease = run('sh', [
    '-c',
    releaseCheckCommand(`${projectSlug}/v${cliPackage.version}`),
  ], {cwd: moduleRoot, env});
  assert.match(matchingRelease.stdout, /matches/);

  const mismatchedRelease = spawnSync('sh', [
    '-c',
    releaseCheckCommand(`${projectSlug}/v9.9.9`),
  ], {cwd: moduleRoot, env, encoding: 'utf8'});
  assert.equal(mismatchedRelease.status, 1, 'a tag with a different version must be rejected');
  assert.match(mismatchedRelease.stderr, /does not match/);

  const wrongPrefix = spawnSync(process.execPath, [
    'scripts/check-release-tag.mjs',
    `${projectSlug}/0.1.0`,
  ], {cwd: moduleRoot, env, encoding: 'utf8'});
  assert.equal(wrongPrefix.status, 1, 'a tag without the v prefix must be rejected');
  assert.match(wrongPrefix.stderr, /tag must start with/);

  await assertEmptyModuleCache(env);

  const binary = join(moduleRoot, cliName);
  assert.ok(await exists(binary), 'build target did not create the CLI_NAME executable');
  const help = run(binary, ['--help']);
  assert.match(help.stdout, new RegExp(`Usage:\\s+${escapeRegExp(cliName)}`));
  assert.match(help.stdout, /Command-line interface for Module Project/);

  const exampleJSON = run(binary, ['example', '--json']);
  assert.equal(exampleJSON.stdout, '{"message":"hello"}\n');
  assert.equal(exampleJSON.stderr, '');
});

test('module render from the checkout builds, tests and vets offline without touching the host root', async () => {
  const hostRoot = join(workRoot, 'module-checkout-host');
  await mkdir(hostRoot, {recursive: true});
  const markerPath = join(hostRoot, 'host-marker.txt');
  await writeFile(markerPath, 'host content\n', 'utf8');

  renderStarter({
    starterRoot: repoRoot,
    mode: 'module',
    output: hostRoot,
    target: 'apps/example',
    placeholders: {
      PROJECT_NAME: 'Checkout Module Project',
      PROJECT_SLUG: 'checkout-module',
      PROJECT_DESCRIPTION: 'Checkout module description.',
      GO_MODULE: 'example.com/checkout-module/cli',
      CLI_NAME: 'checkout-module-cli',
      CLI_PACKAGE_NAME: '@example/checkout-module-cli',
      MODULE_PATH: 'apps/example',
    },
  });

  assert.equal(await readFile(markerPath, 'utf8'), 'host content\n', 'render changed a host root file');
  assert.deepEqual((await readdir(hostRoot)).sort(), ['apps', 'host-marker.txt']);

  const moduleRoot = join(hostRoot, 'apps', 'example');
  const goMod = await readFile(join(moduleRoot, 'go.mod'), 'utf8');
  assert.equal(goMod.split('\n')[0], 'module example.com/checkout-module/cli');
  await assertNoPlaceholders(moduleRoot);
  await assertEditorConfig(moduleRoot, false);

  const workflow = parseYaml(await readFile(join(moduleRoot, '.github', 'workflows', 'npm-release.yml'), 'utf8'));
  assert.equal(
    workflow.env.MODULE_PATH,
    'apps/example',
    'the workflow must use the explicit module path rather than PROJECT_SLUG',
  );

  const env = createGoEnvironment('module-checkout');
  run('go', ['test', './...'], {cwd: moduleRoot, env});
  run('go', ['vet', './...'], {cwd: moduleRoot, env});
  run('go', ['build', '-o', 'checkout-module-cli', './cmd/cli'], {cwd: moduleRoot, env});
  await assertEmptyModuleCache(env);

  const binary = join(moduleRoot, 'checkout-module-cli');
  const exampleJSON = run(binary, ['example', '--json']);
  assert.equal(exampleJSON.stdout, '{"message":"hello"}\n');
  assert.equal(exampleJSON.stderr, '');
});

async function assertStandaloneReleaseFiles(directory) {
  const workflowPath = join(directory, '.github', 'workflows', 'npm-release.yml');
  assert.ok(await exists(workflowPath), 'standalone render must include the workflow at the project root');
  const workflow = await readFile(workflowPath, 'utf8');

  assert.match(workflow, /^name: CLI npm release$/m);
  assert.match(workflow, /^on:\n  pull_request:\n  push:\n    tags:\n      - 'v\*'$/m);
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.match(workflow, /go-version-file: go\.mod/);
  for (const command of [
    'go test ./...',
    'go vet ./...',
    'npm test',
    'npm run build:binaries',
    'mkdir -p dist',
    'npm pack --offline --pack-destination dist',
  ]) {
    assert.match(workflow, new RegExp(`^          ${escapeRegExp(command)}$`, 'm'));
  }
  assert.match(workflow, /node scripts\/check-release-tag\.mjs "\$RELEASE_TAG"/);
  assert.match(workflow, /tarballs=\(\.\/dist\/\*\.tgz\)/);
  assert.doesNotMatch(workflow, /tarballs=\(\.\/\*\.tgz\)/);
  assert.match(workflow, /NPM_REGISTRY_URL/);
  assert.match(workflow, /secrets\.NPM_TOKEN/);
  assert.match(workflow, /npm publish/);
  assert.doesNotMatch(workflow, /MODULE_PATH|nx run|working-directory/);
  assert.doesNotMatch(workflow, /^env:/m, 'the token must not be a workflow-wide environment variable');

  const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  const matchingRelease = run(process.execPath, [
    'scripts/check-release-tag.mjs',
    `v${manifest.version}`,
  ], {cwd: directory});
  assert.match(matchingRelease.stdout, /matches/);

  const mismatchedRelease = spawnSync(process.execPath, [
    'scripts/check-release-tag.mjs',
    'v9.9.9',
  ], {cwd: directory, encoding: 'utf8'});
  assert.equal(mismatchedRelease.status, 1, 'a tag with a different version must be rejected');
  assert.match(mismatchedRelease.stderr, /does not match/);

  const unprefixedRelease = spawnSync(process.execPath, [
    'scripts/check-release-tag.mjs',
    '0.1.0',
  ], {cwd: directory, encoding: 'utf8'});
  assert.equal(unprefixedRelease.status, 1, 'a tag without the v prefix must be rejected');
  assert.match(unprefixedRelease.stderr, /tag must start with v/);

  const malformedRelease = spawnSync(process.execPath, [
    'scripts/check-release-tag.mjs',
    'v0.1',
  ], {cwd: directory, encoding: 'utf8'});
  assert.equal(malformedRelease.status, 1, 'a tag without X.Y.Z must be rejected');
  assert.match(malformedRelease.stderr, /tag version must be X\.Y\.Z/);

  const readme = await readFile(join(directory, 'README.md'), 'utf8');
  assert.match(readme, /\.github\/workflows\/npm-release\.yml/);
  assert.match(readme, /vX\.Y\.Z/);
  assert.match(readme, /NPM_REGISTRY_URL/);
  assert.match(readme, /NPM_TOKEN/);
  assert.match(readme, /npm run release:check -- v0\.1\.0/);
  assert.match(readme, /go build -o/);
  assert.match(readme, /npm run build:binaries/);
  assert.match(readme, /npm pack --offline --pack-destination dist/);
  assert.match(readme, /\.\/dist\/<tarball-created-above>\.tgz/);
  assert.match(readme, /bin\/dist\//);
  assert.doesNotMatch(readme, /module overlay|Nx target/);

  const cliName = Object.keys(manifest.bin)[0];
  const standaloneIgnore = (await readFile(join(directory, '.gitignore'), 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  for (const pattern of ['dist/', cliName]) {
    assert.ok(standaloneIgnore.includes(pattern), `standalone .gitignore must ignore ${pattern}`);
  }
}

async function assertRenderedGoModule(directory, {goModule, cliName, projectName}) {
  const goMod = await readFile(join(directory, 'go.mod'), 'utf8');
  assert.equal(goMod.split('\n')[0], `module ${goModule}`);
  assert.match(goMod, /^go 1\.27$/m);
  await assertNoPlaceholders(directory);

  const env = createGoEnvironment('standalone');
  run('go', ['test', './...'], {cwd: directory, env});
  run('go', ['vet', './...'], {cwd: directory, env});
  run('go', ['build', '-o', cliName, './cmd/cli'], {cwd: directory, env});

  const versionedBinary = join(directory, `${cliName}-versioned`);
  run('go', [
    'build',
    '-o', versionedBinary,
    '-ldflags', `-X ${goModule}/internal/cli.version=9.9.9 -X ${goModule}/internal/cli.revision=abc123`,
    './cmd/cli',
  ], {cwd: directory, env});
  await assertEmptyModuleCache(env);

  const binary = join(directory, cliName);
  assert.ok(await exists(binary), 'go build did not create the CLI_NAME executable');
  const help = run(binary, ['--help']);
  assert.match(help.stdout, new RegExp(`Usage:\\s+${escapeRegExp(cliName)}`));
  assert.ok(help.stdout.includes(`Command-line interface for ${projectName}`), 'help must describe the project');
  assert.equal(run(binary, []).stdout.trim(), cliName);

  const example = run(binary, ['example']);
  assert.equal(example.stdout, 'hello\n');
  assert.equal(example.stderr, '');
  const exampleJSON = run(binary, ['example', '--json']);
  assert.equal(exampleJSON.stdout, '{"message":"hello"}\n');
  assert.equal(exampleJSON.stderr, '');

  for (const args of [['--version'], ['version']]) {
    const version = run(versionedBinary, args);
    assert.match(version.stdout, /9\.9\.9/);
    assert.match(version.stdout, /abc123/);
    assert.equal(version.stderr, '');
  }

  const completion = run(binary, ['completion', 'bash']);
  assert.match(completion.stdout, new RegExp(escapeRegExp(cliName)));
  assert.equal(completion.stderr, '');

  const usage = spawnSync(binary, ['example', '--unknown'], {cwd: directory, env, encoding: 'utf8'});
  if (usage.error) {
    throw usage.error;
  }
  assert.equal(usage.status, 2, 'invalid usage must exit with status 2');
  assert.equal(usage.stdout, '');
  assert.notEqual(usage.stderr, '');
}

function renderStarter({starterRoot, mode, output, target, placeholders}) {
  const args = [
    rendererCli,
    '--starter', starterRoot,
    '--mode', mode,
    '--output', output,
  ];
  if (target !== undefined) {
    args.push('--target', target);
  }
  for (const [key, value] of Object.entries(placeholders)) {
    args.push('--set', `${key}=${value}`);
  }
  run(process.execPath, args);
}

function standalonePlaceholders(prefix) {
  return {
    PROJECT_NAME: `${prefix} Project`,
    PROJECT_SLUG: `${prefix}-project`,
    PROJECT_DESCRIPTION: `${prefix} project description.`,
    GO_MODULE: `example.com/${prefix}/cli`,
    CLI_NAME: `${prefix}-cli`,
    CLI_PACKAGE_NAME: `@example/${prefix}-cli`,
  };
}

function createGoEnvironment(label) {
  goSequence += 1;
  const cacheRoot = join(workRoot, `go-${label}-${goSequence}`);
  return {
    ...process.env,
    GOFLAGS: '',
    GOENV: 'off',
    GONOSUMDB: '',
    GOSUMDB: 'off',
    GOPROXY: 'off',
    GOTOOLCHAIN: 'local',
    GOWORK: 'off',
    GOMODCACHE: join(cacheRoot, 'modcache'),
    GOCACHE: join(cacheRoot, 'buildcache'),
    GOPATH: join(cacheRoot, 'gopath'),
  };
}

async function assertEmptyModuleCache(env) {
  assert.equal(
    (await listFiles(env.GOMODCACHE)).length,
    0,
    'offline Go validation populated the module cache',
  );
}

async function assertNoProjectJSON(directory) {
  assert.equal(await exists(join(directory, 'project.json')), false);
}

async function assertEditorConfig(directory, expected) {
  assert.equal(
    await exists(join(directory, '.editorconfig')),
    expected,
    expected
      ? 'standalone render must include its own .editorconfig'
      : 'module render must not install its own .editorconfig',
  );
}

async function assertNoPlaceholders(directory) {
  const unresolved = [];
  for (const filePath of await listFiles(directory)) {
    const content = await readFile(filePath);
    if (content.includes(0)) {
      continue;
    }
    const matches = content.toString('utf8').match(/__[A-Z0-9_]+__/g);
    if (matches !== null) {
      unresolved.push(`${relative(directory, filePath)}: ${[...new Set(matches)].join(', ')}`);
    }
  }
  assert.deepEqual(unresolved, [], `unresolved placeholders:\n${unresolved.join('\n')}`);
}

async function listFiles(directory) {
  let entries;
  try {
    entries = await readdir(directory, {withFileTypes: true});
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const files = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listFiles(entryPath));
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }
  return files;
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function run(command, args, {cwd = repoRoot, env = process.env} = {}) {
  const result = spawnSync(command, args, {cwd, env, encoding: 'utf8'});
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error([
      `Command failed with exit code ${result.status}: ${command} ${args.join(' ')}`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join('\n'));
  }
  return result;
}

function runCommands(step) {
  return step.run
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function assertNoNpmExecutable(step) {
  if (typeof step.run !== 'string') {
    return;
  }
  const offending = runCommands(step)
    .filter((line) => /(^|[\s;&|(])npm(?=\s|$)/.test(line));
  assert.deepEqual(offending, [], `${step.name} must not execute the npm executable`);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
