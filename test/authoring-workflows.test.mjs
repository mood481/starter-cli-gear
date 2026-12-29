import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {parse as parseYaml} from 'yaml';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function readWorkflow(name) {
  const text = await readFile(join(repoRoot, '.github', 'workflows', name), 'utf8');
  return {text, workflow: parseYaml(text)};
}

function stepsOf(workflow) {
  return Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
}

function stepNamed(steps, name) {
  const step = steps.find((candidate) => candidate.name === name);
  assert.ok(step, `workflow is missing the "${name}" step`);
  return step;
}

function assertCommonToolchain(steps) {
  const goStep = stepNamed(steps, 'Set up Go');
  assert.match(goStep.uses, /^actions\/setup-go@/);
  assert.equal(goStep.with['go-version-file'], 'template/go.mod');
  assert.equal(goStep.with.cache, false);

  const nodeStep = stepNamed(steps, 'Set up Node.js');
  assert.match(nodeStep.uses, /^actions\/setup-node@/);
  assert.ok(
    nodeVersionAtLeast(String(nodeStep.with['node-version']), [24, 20, 0]),
    `node-version ${nodeStep.with['node-version']} must be >= 24.20.0`,
  );
  assert.equal(nodeStep.with['package-manager-cache'], false);

  const pnpmStep = stepNamed(steps, 'Enable pnpm');
  assert.match(pnpmStep.run, /corepack enable/);
  assert.match(pnpmStep.run, /corepack prepare pnpm@11\.25\.0 --activate/);

  const installStep = stepNamed(steps, 'Install authoring dependencies');
  assert.equal(installStep.run.trim(), 'pnpm install --frozen-lockfile --ignore-scripts');
  assert.equal(installStep['continue-on-error'], undefined, 'dependency failure must be visible, not skipped');

  const validateStep = stepNamed(steps, 'Validate starter');
  assert.equal(validateStep.run.trim(), 'pnpm validate');
  assert.doesNotMatch(JSON.stringify(validateStep), /secrets\./, 'validation must not receive credentials');
  return {installStep, validateStep};
}

function nodeVersionAtLeast(version, minimum) {
  const parts = version.split('.').map((part) => Number.parseInt(part, 10));
  for (let index = 0; index < minimum.length; index += 1) {
    if ((parts[index] ?? 0) > minimum[index]) return true;
    if ((parts[index] ?? 0) < minimum[index]) return false;
  }
  return true;
}

test('ordinary CI validates PRs and devel pushes from provisioned toolchains without publishing', async () => {
  const {text, workflow} = await readWorkflow('ci.yml');
  const on = workflow.on;

  assert.deepEqual([...on.pull_request.branches].sort(), ['devel', 'main']);
  assert.deepEqual(on.push.branches, ['devel']);
  assert.equal(on.push.tags, undefined, 'ordinary CI must not run on tags');
  assert.equal(on.workflow_dispatch, undefined);
  assert.deepEqual(workflow.permissions, {contents: 'read'});
  assert.doesNotMatch(text, /pull_request_target/, 'untrusted PR code must never build under pull_request_target');
  assert.doesNotMatch(text, /starter-publish publish|pnpm publish|npm publish/, 'ordinary CI must not publish');

  for (const job of Object.values(workflow.jobs)) {
    assert.doesNotMatch(JSON.stringify(job.env ?? {}), /secrets\./, 'credentials must not be job-wide');
  }

  const steps = stepsOf(workflow);
  const {installStep, validateStep} = assertCommonToolchain(steps);
  // PR runs stay anonymous; only trusted non-PR runs may use a token, and
  // only for the --ignore-scripts install step: the optional read-only
  // GITEA_READ_TOKEN when configured, otherwise GITEA_TOKEN as fallback.
  assert.match(installStep.env.NODE_AUTH_TOKEN, /secrets\.GITEA_READ_TOKEN \|\| secrets\.GITEA_TOKEN/);
  assert.match(installStep.env.NODE_AUTH_TOKEN, /pull_request/);
  for (const step of steps) {
    if (step !== installStep) {
      assert.doesNotMatch(JSON.stringify(step), /secrets\.GITEA_TOKEN/, `ordinary CI must scope the fallback token to the install step (${step.name})`);
    }
  }
  assert.ok(steps.indexOf(installStep) < steps.indexOf(validateStep));
});

test('release workflow provisions the same toolchain, validates the release commit, and scopes credentials', async () => {
  const {text, workflow} = await readWorkflow('starter-publish.yml');
  const on = workflow.on;

  assert.deepEqual(on.push.tags, ['v*']);
  assert.equal(on.push.branches, undefined, 'release workflow must not run on branch pushes');
  assert.ok(on.workflow_dispatch.inputs.prerelease, 'manual prerelease dispatch must be preserved');
  assert.deepEqual(workflow.permissions, {contents: 'read'});
  assert.doesNotMatch(text, /pull_request/);

  const job = workflow.jobs.publish;
  assert.doesNotMatch(JSON.stringify(job.env ?? {}), /secrets\./, 'credentials must not be job-wide');
  assert.doesNotMatch(JSON.stringify(workflow.env ?? {}), /secrets\./, 'credentials must not be workflow-wide');
  assert.match(text, /GITEA_NPM_REGISTRY.*vars\.GITEA_NPM_REGISTRY/, 'registry remains configurable');
  assert.match(text, /approved Gitea npm endpoint/, 'registry endpoint stays validated');

  const steps = job.steps;
  const {installStep, validateStep} = assertCommonToolchain(steps);
  // Install prefers the optional read-only token and falls back to
  // GITEA_TOKEN only when the read token is not configured.
  assert.match(installStep.env.NODE_AUTH_TOKEN, /secrets\.GITEA_READ_TOKEN \|\| secrets\.GITEA_TOKEN/);

  const planStep = stepNamed(steps, 'Validate release plan');
  assert.match(planStep.run, /starter-publish plan/);
  const publishStep = stepNamed(steps, 'Publish to Gitea');
  assert.match(publishStep.run, /starter-publish publish$/m);
  assert.equal(publishStep.env.GITEA_TOKEN, '${{ secrets.GITEA_TOKEN }}');
  assert.match(publishStep.if, /workflow_dispatch/);
  assert.match(publishStep.if, /github\.ref_type == 'tag'/);
  assert.ok(steps.indexOf(validateStep) < steps.indexOf(planStep), 'release commit must validate before planning');
  assert.ok(steps.indexOf(planStep) < steps.indexOf(publishStep), 'plan must precede publication');

  for (const step of steps) {
    if (step !== publishStep && step !== installStep) {
      assert.doesNotMatch(JSON.stringify(step), /GITEA_TOKEN(?!_READ)/, `write token must stay scoped to publishing and the fallback install step (${step.name})`);
    }
  }
});

test('authoring pins stay aligned with the declared toolchain', async () => {
  const manifest = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.packageManager, 'pnpm@11.25.0');
  assert.equal(manifest.engines.node, '>=24.20.0');

  const goMod = await readFile(join(repoRoot, 'template', 'go.mod'), 'utf8');
  assert.match(goMod, /^go 1\.27$/m);

  const nvmrc = (await readFile(join(repoRoot, '.nvmrc'), 'utf8')).trim();
  assert.ok(nodeVersionAtLeast(nvmrc, [24, 20, 0]), '.nvmrc must select Node >= 24.20.0');
});
