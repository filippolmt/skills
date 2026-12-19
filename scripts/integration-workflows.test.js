const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pushPaths } = require('./smoke-scope');

const root = path.join(__dirname, '..');

for (const [name, generators, smoke] of [
  ['pi', ['gen-skills-tree', 'gen-distribution', 'gen-pi'], 'test-pi-package.sh'],
  ['codex', ['gen-skills-tree', 'gen-distribution', 'gen-codex'], 'test-codex-marketplace.sh'],
]) {
  const read = () => fs.readFileSync(path.join(root, `.github/workflows/${name}-integration.yml`), 'utf8');

  test(`${name} integration covers projection inputs`, () => {
    const paths = pushPaths(read());
    for (const input of ['shared/**', 'scripts/catalog.js', 'LICENSE', 'overlays/**', 'scripts/smoke-scope.js',
      `.github/workflows/${name}-integration.yml`,
      ...(name === 'codex' ? ['scripts/codex-smoke-warnings.js', 'scripts/prefetch-impeccable-engine.sh'] : [])]) {
      assert.ok(paths.includes(input), `push must cover ${input}`);
    }
  });

  // ADR-0054: branch protection requires this check, so it must report on every pull request.
  test(`${name} integration runs on every pull request and gates its smoke on scope`, () => {
    const workflow = read();
    assert.match(workflow, /^  pull_request:\n  push:\n/m, 'pull_request must carry no path filter');
    const steps = workflow.split(/^    steps:\n/m)[1].split(/^(?=      - )/m).filter((step) => step.startsWith('      - '));
    assert.match(steps[0], /actions\/checkout/);
    assert.match(steps[1], /id: scope/);
    assert.match(steps[1], new RegExp(`node scripts/smoke-scope\\.js \\.github/workflows/${name}-integration\\.yml`));
    assert.doesNotMatch(steps[1], /\| *(tee|cat)/, 'a pipe would hide a failing scope step: the default shell has no pipefail');
    for (const step of steps.slice(2)) {
      assert.match(step, /^        if: steps\.scope\.outputs\.run == 'true'$/m, `ungated step: ${step.split('\n')[0]}`);
    }
  });

  test(`${name} integration materializes projections before its smoke test`, () => {
    const workflow = read();
    const smokeIndex = workflow.lastIndexOf(smoke);

    assert.doesNotMatch(workflow, /node scripts\/gen-[^\n]+ --check/);
    assert.notStrictEqual(smokeIndex, -1);
    for (const generator of generators) {
      const generatorIndex = workflow.lastIndexOf(`node scripts/${generator}.js`);
      assert.notStrictEqual(generatorIndex, -1);
      assert.ok(generatorIndex < smokeIndex, `${generator} must run before ${smoke}`);
    }
  });
}
